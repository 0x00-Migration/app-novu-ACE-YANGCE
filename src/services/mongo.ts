import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import tls from 'node:tls';
import { getAppDataDir } from './redis.ts';

export const DEFAULT_MONGO_SOCKET = '/tmp/mongodb-27017.sock';
export const DEFAULT_MONGO_SOCKET_URI = 'mongodb://%2Ftmp%2Fmongodb-27017.sock/novu-db';
export const DEFAULT_MONGO_TCP_URI = 'mongodb://127.0.0.1:27017/novu-db';

export type MongoConfigSource = 'env' | 'config' | 'auto-socket' | 'auto-tcp' | 'custom';

export interface AppConfig {
  mongoUrl?: string;
  updatedAt?: string;
}

export interface MongoProbeResult {
  ok: boolean;
  uri: string;
  displayUri: string;
  source: MongoConfigSource;
  version?: string;
  maxWireVersion?: number;
  latencyMs: number;
  error?: string;
  errorCode?: string;
  checkedAt: string;
}

// ============================================================================
// Minimal zero-dependency BSON encoder / decoder (supports MongoDB OP_MSG)
// ============================================================================

type BsonValue =
  | null
  | boolean
  | number
  | bigint
  | string
  | Buffer
  | BsonValue[]
  | { [key: string]: BsonValue };

function encodeCString(str: string): Buffer {
  return Buffer.concat([Buffer.from(str, 'utf8'), Buffer.from([0])]);
}

function encodeBsonDocument(doc: Record<string, BsonValue>): Buffer {
  const chunks: Buffer[] = [];
  for (const [key, value] of Object.entries(doc)) {
    if (value === undefined) continue;
    const keyBuf = encodeCString(key);

    if (value === null) {
      chunks.push(Buffer.from([0x0a]), keyBuf);
    } else if (typeof value === 'boolean') {
      chunks.push(Buffer.from([0x08]), keyBuf, Buffer.from([value ? 1 : 0]));
    } else if (typeof value === 'number') {
      if (Number.isInteger(value) && value >= -2147483648 && value <= 2147483647) {
        const b = Buffer.alloc(4);
        b.writeInt32LE(value, 0);
        chunks.push(Buffer.from([0x10]), keyBuf, b);
      } else {
        const b = Buffer.alloc(8);
        b.writeDoubleLE(value, 0);
        chunks.push(Buffer.from([0x01]), keyBuf, b);
      }
    } else if (typeof value === 'bigint') {
      const b = Buffer.alloc(8);
      b.writeBigInt64LE(value, 0);
      chunks.push(Buffer.from([0x12]), keyBuf, b);
    } else if (typeof value === 'string') {
      const strBuf = Buffer.from(value, 'utf8');
      const lenBuf = Buffer.alloc(4);
      lenBuf.writeInt32LE(strBuf.length + 1, 0);
      chunks.push(Buffer.from([0x02]), keyBuf, lenBuf, strBuf, Buffer.from([0]));
    } else if (Buffer.isBuffer(value)) {
      const lenBuf = Buffer.alloc(4);
      lenBuf.writeInt32LE(value.length, 0);
      chunks.push(Buffer.from([0x05]), keyBuf, lenBuf, Buffer.from([0x00]), value);
    } else if (Array.isArray(value)) {
      const arrObj: Record<string, BsonValue> = {};
      value.forEach((v, i) => {
        arrObj[String(i)] = v;
      });
      const nested = encodeBsonDocument(arrObj);
      chunks.push(Buffer.from([0x04]), keyBuf, nested);
    } else if (typeof value === 'object') {
      const nested = encodeBsonDocument(value as Record<string, BsonValue>);
      chunks.push(Buffer.from([0x03]), keyBuf, nested);
    }
  }
  const body = Buffer.concat(chunks);
  const totalLen = 4 + body.length + 1;
  const header = Buffer.alloc(4);
  header.writeInt32LE(totalLen, 0);
  return Buffer.concat([header, body, Buffer.from([0x00])]);
}

function decodeBsonDocument(buf: Buffer, offset = 0): { doc: Record<string, any>; nextOffset: number } {
  const size = buf.readInt32LE(offset);
  const end = offset + size - 1;
  let pos = offset + 4;
  const doc: Record<string, any> = {};

  while (pos < end) {
    const type = buf[pos++];
    if (type === 0) break;

    const nul = buf.indexOf(0, pos);
    if (nul === -1 || nul > end) throw new Error('Invalid BSON key');
    const key = buf.toString('utf8', pos, nul);
    pos = nul + 1;

    switch (type) {
      case 0x01: // double
        doc[key] = buf.readDoubleLE(pos);
        pos += 8;
        break;
      case 0x02: { // string
        const len = buf.readInt32LE(pos);
        pos += 4;
        doc[key] = buf.toString('utf8', pos, pos + len - 1);
        pos += len;
        break;
      }
      case 0x03: { // embedded document
        const sub = decodeBsonDocument(buf, pos);
        doc[key] = sub.doc;
        pos = sub.nextOffset;
        break;
      }
      case 0x04: { // array
        const sub = decodeBsonDocument(buf, pos);
        doc[key] = Object.values(sub.doc);
        pos = sub.nextOffset;
        break;
      }
      case 0x05: { // binary
        const len = buf.readInt32LE(pos);
        pos += 4;
        pos += 1; // subtype
        doc[key] = Buffer.from(buf.subarray(pos, pos + len));
        pos += len;
        break;
      }
      case 0x07: // ObjectId
        doc[key] = buf.subarray(pos, pos + 12).toString('hex');
        pos += 12;
        break;
      case 0x08: // boolean
        doc[key] = buf[pos++] !== 0;
        break;
      case 0x09: // UTC datetime
        doc[key] = new Date(Number(buf.readBigInt64LE(pos)));
        pos += 8;
        break;
      case 0x0a: // null
        doc[key] = null;
        break;
      case 0x10: // int32
        doc[key] = buf.readInt32LE(pos);
        pos += 4;
        break;
      case 0x11: // timestamp
        doc[key] = buf.readBigUInt64LE(pos);
        pos += 8;
        break;
      case 0x12: // int64
        doc[key] = Number(buf.readBigInt64LE(pos));
        pos += 8;
        break;
      case 0x13: // decimal128
        doc[key] = buf.subarray(pos, pos + 16).toString('hex');
        pos += 16;
        break;
      default:
        // Skip unsupported rare types safely by terminating parse of remaining fields
        return { doc, nextOffset: offset + size };
    }
  }

  return { doc, nextOffset: offset + size };
}

// ============================================================================
// MongoDB URI parsing & masking
// ============================================================================

interface ParsedMongoUri {
  normalizedUri: string;
  displayUri: string;
  socketPath?: string;
  host?: string;
  port?: number;
  database: string;
  username?: string;
  password?: string;
  authSource: string;
  useTls: boolean;
}

export function normalizeMongoUri(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return DEFAULT_MONGO_TCP_URI;
  if (trimmed.startsWith('/')) {
    return `mongodb://${encodeURIComponent(trimmed)}/novu-db`;
  }
  return trimmed;
}

export function maskMongoUri(raw: string): string {
  try {
    const normalized = normalizeMongoUri(raw);
    return normalized.replace(/^(mongodb(?:\+srv)?:\/\/[^:/?#]+):([^@/?#]+)@/, '$1:***@');
  } catch {
    return raw;
  }
}

function parseMongoUri(raw: string): ParsedMongoUri {
  const normalizedUri = normalizeMongoUri(raw);
  const displayUri = maskMongoUri(normalizedUri);

  if (!normalizedUri.startsWith('mongodb://')) {
    if (normalizedUri.startsWith('mongodb+srv://')) {
      throw new Error(
        'mongodb+srv:// requires DNS SRV resolution; please provide a standard mongodb:// host:port URI for local/self-hosted MongoDB'
      );
    }
    throw new Error('MongoDB URI must start with mongodb:// or be a Unix socket path (e.g. /tmp/mongodb-27017.sock)');
  }

  const rest = normalizedUri.slice('mongodb://'.length);
  const qIndex = rest.indexOf('?');
  const mainPart = qIndex === -1 ? rest : rest.slice(0, qIndex);
  const queryPart = qIndex === -1 ? '' : rest.slice(qIndex + 1);
  const params = new URLSearchParams(queryPart);

  let authPart = '';
  let hostAndDb = mainPart;
  const atIndex = mainPart.lastIndexOf('@');
  if (atIndex !== -1) {
    authPart = mainPart.slice(0, atIndex);
    hostAndDb = mainPart.slice(atIndex + 1);
  }

  let username: string | undefined;
  let password: string | undefined;
  if (authPart) {
    const colon = authPart.indexOf(':');
    if (colon === -1) {
      username = decodeURIComponent(authPart);
    } else {
      username = decodeURIComponent(authPart.slice(0, colon));
      password = decodeURIComponent(authPart.slice(colon + 1));
    }
  }

  const slashIndex = hostAndDb.indexOf('/');
  const hostsRaw = slashIndex === -1 ? hostAndDb : hostAndDb.slice(0, slashIndex);
  const database = (slashIndex === -1 ? '' : hostAndDb.slice(slashIndex + 1)) || 'novu-db';
  const firstHost = hostsRaw.split(',')[0]?.trim() || '';
  if (!firstHost) {
    throw new Error('MongoDB URI is missing host or Unix socket path');
  }

  const authSource = params.get('authSource') || (username ? 'admin' : database);
  const useTls =
    params.get('tls') === 'true' || params.get('ssl') === 'true';

  const decodedHost = decodeURIComponent(firstHost);
  if (decodedHost.startsWith('/') || decodedHost.endsWith('.sock')) {
    return {
      normalizedUri,
      displayUri,
      socketPath: decodedHost,
      database,
      username,
      password,
      authSource,
      useTls,
    };
  }

  // Handle IPv6 [::1]:27017 or host:port
  let host = decodedHost;
  let port = 27017;
  if (decodedHost.startsWith('[')) {
    const closeBracket = decodedHost.indexOf(']');
    if (closeBracket === -1) throw new Error('Invalid IPv6 host in MongoDB URI');
    host = decodedHost.slice(1, closeBracket);
    const portPart = decodedHost.slice(closeBracket + 1);
    if (portPart.startsWith(':')) {
      port = Number.parseInt(portPart.slice(1), 10);
    }
  } else {
    const colon = decodedHost.lastIndexOf(':');
    if (colon !== -1) {
      host = decodedHost.slice(0, colon);
      port = Number.parseInt(decodedHost.slice(colon + 1), 10);
    }
  }

  if (!host || !Number.isFinite(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid MongoDB host/port: ${firstHost}`);
  }

  return {
    normalizedUri,
    displayUri,
    host,
    port,
    database,
    username,
    password,
    authSource,
    useTls,
  };
}

// ============================================================================
// MongoDB OP_MSG transport & SCRAM-SHA-256 auth
// ============================================================================

let nextRequestId = 1;

function buildOpMsg(commandDoc: Record<string, BsonValue>): { requestId: number; packet: Buffer } {
  const requestId = nextRequestId++;
  const bsonBody = encodeBsonDocument(commandDoc);
  const totalLength = 16 + 4 + 1 + bsonBody.length;
  const header = Buffer.alloc(21);
  header.writeInt32LE(totalLength, 0);
  header.writeInt32LE(requestId, 4);
  header.writeInt32LE(0, 8); // responseTo
  header.writeInt32LE(2013, 12); // OP_MSG
  header.writeUInt32LE(0, 16); // flagBits
  header.writeUInt8(0, 20); // section kind 0 (body)
  return { requestId, packet: Buffer.concat([header, bsonBody]) };
}

async function sendOpMsg(
  socket: net.Socket,
  commandDoc: Record<string, BsonValue>,
  timeoutMs: number
): Promise<Record<string, any>> {
  return await new Promise((resolve, reject) => {
    const { packet } = buildOpMsg(commandDoc);
    let buffer = Buffer.alloc(0);
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('close', onClose);
    };

    const finish = (err: Error | null, res?: Record<string, any>) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) reject(err);
      else resolve(res ?? {});
    };

    const timer = setTimeout(() => {
      finish(new Error(`MongoDB command timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    const onError = (err: Error) => finish(err);
    const onClose = () => finish(new Error('MongoDB closed connection unexpectedly'));

    const onData = (chunk: Buffer) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length < 4) return;
      const msgLen = buffer.readInt32LE(0);
      if (msgLen < 21 || msgLen > 16 * 1024 * 1024) {
        finish(new Error(`Unexpected MongoDB wire message length: ${msgLen}`));
        return;
      }
      if (buffer.length < msgLen) return;

      const opCode = buffer.readInt32LE(12);
      try {
        if (opCode === 2013) {
          // OP_MSG: 16 header + 4 flagBits + 1 kind
          const { doc } = decodeBsonDocument(buffer, 21);
          finish(null, doc);
        } else if (opCode === 1) {
          // Legacy OP_REPLY: 16 header + 20 reply fields
          const { doc } = decodeBsonDocument(buffer, 36);
          finish(null, doc);
        } else {
          finish(new Error(`Unsupported MongoDB response opcode: ${opCode}`));
        }
      } catch (err) {
        finish(err instanceof Error ? err : new Error(String(err)));
      }
    };

    socket.on('data', onData);
    socket.once('error', onError);
    socket.once('close', onClose);
    socket.write(packet);
  });
}

function xorBuffers(a: Buffer, b: Buffer): Buffer {
  const out = Buffer.alloc(a.length);
  for (let i = 0; i < a.length; i++) {
    out[i] = a[i]! ^ b[i]!;
  }
  return out;
}

async function authenticateScramSha256(
  socket: net.Socket,
  username: string,
  password: string,
  authSource: string,
  timeoutMs: number
): Promise<void> {
  const cleanUser = username.replace(/=/g, '=3D').replace(/,/g, '=2C');
  const clientNonce = crypto.randomBytes(18).toString('base64');
  const clientFirstBare = `n=${cleanUser},r=${clientNonce}`;
  const clientFirst = `n,,${clientFirstBare}`;

  const startRes = await sendOpMsg(
    socket,
    {
      saslStart: 1,
      mechanism: 'SCRAM-SHA-256',
      payload: Buffer.from(clientFirst, 'utf8'),
      autoAuthorize: 1,
      $db: authSource,
    },
    timeoutMs
  );
  if (!startRes.ok) {
    throw new Error(startRes.errmsg || 'MongoDB SCRAM-SHA-256 saslStart failed');
  }

  const serverFirstStr = Buffer.isBuffer(startRes.payload)
    ? startRes.payload.toString('utf8')
    : String(startRes.payload || '');
  const fields = Object.fromEntries(
    serverFirstStr.split(',').map((part) => {
      const idx = part.indexOf('=');
      return [part.slice(0, idx), part.slice(idx + 1)];
    })
  );

  const serverNonce = fields.r;
  const salt = Buffer.from(fields.s || '', 'base64');
  const iterations = Number.parseInt(fields.i || '0', 10);
  if (!serverNonce || !serverNonce.startsWith(clientNonce) || !iterations) {
    throw new Error('Invalid SCRAM-SHA-256 challenge from MongoDB server');
  }

  const saltedPassword = crypto.pbkdf2Sync(password, salt, iterations, 32, 'sha256');
  const clientKey = crypto.createHmac('sha256', saltedPassword).update('Client Key').digest();
  const storedKey = crypto.createHash('sha256').update(clientKey).digest();

  const clientFinalWithoutProof = `c=biws,r=${serverNonce}`;
  const authMessage = `${clientFirstBare},${serverFirstStr},${clientFinalWithoutProof}`;
  const clientSignature = crypto.createHmac('sha256', storedKey).update(authMessage).digest();
  const clientProof = xorBuffers(clientKey, clientSignature).toString('base64');
  const clientFinal = `${clientFinalWithoutProof},p=${clientProof}`;

  const contRes = await sendOpMsg(
    socket,
    {
      saslContinue: 1,
      conversationId: startRes.conversationId,
      payload: Buffer.from(clientFinal, 'utf8'),
      $db: authSource,
    },
    timeoutMs
  );
  if (!contRes.ok) {
    throw new Error(contRes.errmsg || 'MongoDB authentication failed');
  }

  if (!contRes.done) {
    const finalRes = await sendOpMsg(
      socket,
      {
        saslContinue: 1,
        conversationId: startRes.conversationId,
        payload: Buffer.alloc(0),
        $db: authSource,
      },
      timeoutMs
    );
    if (!finalRes.ok) {
      throw new Error(finalRes.errmsg || 'MongoDB authentication finalize failed');
    }
  }
}

// ============================================================================
// Public Config & Prober API
// ============================================================================

export function getConfigFilePath(appDataDir?: string): string {
  return path.join(getAppDataDir(appDataDir), 'config.json');
}

export function loadAppConfig(appDataDir?: string): AppConfig {
  const filePath = getConfigFilePath(appDataDir);
  try {
    if (!fs.existsSync(filePath)) return {};
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

export function saveMongoUrlConfig(mongoUrl: string, appDataDir?: string): AppConfig {
  const filePath = getConfigFilePath(appDataDir);
  const existing = loadAppConfig(appDataDir);
  const next: AppConfig = {
    ...existing,
    mongoUrl: normalizeMongoUri(mongoUrl),
    updatedAt: new Date().toISOString(),
  };
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
  return next;
}

export async function probeMongoUri(
  rawUri: string,
  options: { timeoutMs?: number; source?: MongoConfigSource } = {}
): Promise<MongoProbeResult> {
  const timeoutMs = options.timeoutMs ?? 2500;
  const source: MongoConfigSource = options.source ?? 'custom';
  const start = Date.now();
  const checkedAt = new Date().toISOString();

  let parsed: ParsedMongoUri;
  try {
    parsed = parseMongoUri(rawUri);
  } catch (err) {
    return {
      ok: false,
      uri: rawUri,
      displayUri: maskMongoUri(rawUri),
      source,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : String(err),
      errorCode: 'INVALID_URI',
      checkedAt,
    };
  }

  let socket: net.Socket | null = null;
  try {
    socket = await new Promise<net.Socket>((resolve, reject) => {
      let settled = false;
      const done = (err: Error | null, s?: net.Socket) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (err) {
          s?.destroy();
          reject(err);
        } else {
          resolve(s!);
        }
      };

      const s = parsed.socketPath
        ? net.createConnection({ path: parsed.socketPath })
        : parsed.useTls
          ? tls.connect({ host: parsed.host!, port: parsed.port!, servername: parsed.host! })
          : net.createConnection({ host: parsed.host!, port: parsed.port! });

      const timer = setTimeout(() => {
        done(new Error(`Connection timed out after ${timeoutMs}ms`), s);
      }, timeoutMs);

      s.once('error', (err) => done(err, s));
      s.once(parsed.useTls ? 'secureConnect' : 'connect', () => done(null, s));
    });

    const remaining = () => Math.max(400, timeoutMs - (Date.now() - start));

    const helloRes = await sendOpMsg(socket, { hello: 1, $db: 'admin' }, remaining());
    if (!helloRes.ok) {
      throw new Error(helloRes.errmsg || 'MongoDB hello handshake failed');
    }

    if (parsed.username && parsed.password !== undefined) {
      await authenticateScramSha256(socket, parsed.username, parsed.password, parsed.authSource, remaining());
    }

    let version: string | undefined;
    try {
      const buildInfo = await sendOpMsg(socket, { buildInfo: 1, $db: 'admin' }, remaining());
      if (buildInfo.ok && typeof buildInfo.version === 'string') {
        version = buildInfo.version;
      }
    } catch {
      // buildInfo may be restricted on some auth-limited accounts; fallback to ping
    }

    const pingRes = await sendOpMsg(socket, { ping: 1, $db: parsed.database }, remaining());
    if (!pingRes.ok) {
      throw new Error(pingRes.errmsg || 'MongoDB ping failed');
    }

    return {
      ok: true,
      uri: parsed.normalizedUri,
      displayUri: parsed.displayUri,
      source,
      version: version || 'connected',
      maxWireVersion: typeof helloRes.maxWireVersion === 'number' ? helloRes.maxWireVersion : undefined,
      latencyMs: Date.now() - start,
      checkedAt,
    };
  } catch (err) {
    const nodeErr = err as NodeJS.ErrnoException;
    return {
      ok: false,
      uri: parsed.normalizedUri,
      displayUri: parsed.displayUri,
      source,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : String(err),
      errorCode: nodeErr?.code || 'CONNECTION_FAILED',
      checkedAt,
    };
  } finally {
    if (socket) {
      socket.destroy();
    }
  }
}

export async function resolveAndProbeMongo(options: {
  appDataDir?: string;
  timeoutMs?: number;
} = {}): Promise<MongoProbeResult> {
  const timeoutMs = options.timeoutMs ?? 2500;

  // 1. Explicit MONGO_URL environment override
  if (process.env.MONGO_URL && process.env.MONGO_URL.trim()) {
    return await probeMongoUri(process.env.MONGO_URL.trim(), { timeoutMs, source: 'env' });
  }

  // 2. Saved config in $ACDE_APP_DATA/config.json
  const cfg = loadAppConfig(options.appDataDir);
  if (cfg.mongoUrl && cfg.mongoUrl.trim()) {
    return await probeMongoUri(cfg.mongoUrl.trim(), { timeoutMs, source: 'config' });
  }

  // 3. Default auto-probe order: AF_UNIX /tmp/mongodb-27017.sock first, then 127.0.0.1:27017/novu-db
  if (fs.existsSync(DEFAULT_MONGO_SOCKET)) {
    const sockRes = await probeMongoUri(DEFAULT_MONGO_SOCKET_URI, {
      timeoutMs: Math.min(timeoutMs, 1500),
      source: 'auto-socket',
    });
    if (sockRes.ok) return sockRes;
  }

  return await probeMongoUri(DEFAULT_MONGO_TCP_URI, { timeoutMs, source: 'auto-tcp' });
}
