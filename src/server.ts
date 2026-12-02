import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getConfigFilePath,
  probeMongoUri,
  resolveAndProbeMongo,
  saveMongoUrlConfig,
  type MongoProbeResult,
} from './services/mongo.ts';
import { getAppDataDir, startEmbeddedRedis, type RedisHandle } from './services/redis.ts';

const THIS_DIR =
  typeof import.meta.dirname === 'string'
    ? import.meta.dirname
    : path.dirname(fileURLToPath(import.meta.url));

const PROJECT_ROOT = path.resolve(THIS_DIR, '..');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

let redisHandle: RedisHandle | null = null;
let redisError: string | null = null;
let lastMongoStatus: MongoProbeResult | null = null;
let shuttingDown = false;

async function initInfrastructure(): Promise<void> {
  const appDataDir = getAppDataDir();
  console.log(`[novu-backend] starting with ACDE_APP_DATA=${appDataDir}`);

  try {
    redisHandle = await startEmbeddedRedis({ appDataDir });
    redisError = null;
    console.log(
      `[novu-backend] embedded redis ready at ${redisHandle.host}:${redisHandle.port} (pid=${redisHandle.pid}, dir=${redisHandle.dataDir})`
    );
  } catch (err) {
    redisHandle = null;
    redisError = err instanceof Error ? err.message : String(err);
    console.error(`[novu-backend] embedded redis failed to start: ${redisError}`);
  }

  // Probe MongoDB safely — never crash if external MongoDB is not running
  try {
    lastMongoStatus = await resolveAndProbeMongo({ appDataDir, timeoutMs: 2500 });
    if (lastMongoStatus.ok) {
      console.log(
        `[novu-backend] MongoDB connected: ${lastMongoStatus.displayUri} (v${lastMongoStatus.version}, ${lastMongoStatus.latencyMs}ms)`
      );
    } else {
      console.warn(
        `[novu-backend] MongoDB not available (${lastMongoStatus.displayUri}): ${lastMongoStatus.error}`
      );
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`[novu-backend] unexpected MongoDB probe error: ${msg}`);
  }
}

async function buildStatusPayload(refreshMongo = false) {
  const appDataDir = getAppDataDir();
  const configFilePath = getConfigFilePath(appDataDir);

  if (refreshMongo || !lastMongoStatus) {
    lastMongoStatus = await resolveAndProbeMongo({ appDataDir, timeoutMs: 2500 });
  }

  let redisStatus: {
    ok: boolean;
    host?: string;
    port?: number;
    pid?: number;
    dataDir?: string;
    binaryPath?: string;
    latencyMs?: number;
    error?: string;
  };

  if (redisHandle && redisHandle.isRunning()) {
    const ping = await redisHandle.ping(1000);
    redisStatus = {
      ok: ping.ok,
      host: redisHandle.host,
      port: redisHandle.port,
      pid: redisHandle.pid,
      dataDir: redisHandle.dataDir,
      binaryPath: redisHandle.binaryPath,
      latencyMs: ping.latencyMs,
      error: ping.error,
    };
  } else {
    redisStatus = {
      ok: false,
      error: redisError || 'Embedded Redis process is not running',
    };
  }

  const mongoOk = Boolean(lastMongoStatus?.ok);
  return {
    app: 'novu',
    phase: 'phase-1',
    runtime: typeof (globalThis as any).Bun !== 'undefined' ? `bun/${(globalThis as any).Bun.version}` : `node/${process.version}`,
    appDataDir,
    configFilePath,
    mongo: lastMongoStatus,
    redis: redisStatus,
    novuReady: mongoOk && redisStatus.ok,
    checkedAt: new Date().toISOString(),
  };
}

function sendJson(res: ServerResponse, statusCode: number, data: unknown): void {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 64 * 1024) {
      throw new Error('Request body too large');
    }
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  const parsed = JSON.parse(text);
  return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
}

function tryServeStatic(pathname: string, res: ServerResponse): boolean {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const resolved = path.resolve(PROJECT_ROOT, rel);
  if (!resolved.startsWith(PROJECT_ROOT)) return false;

  if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    return false;
  }

  const ext = path.extname(resolved).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store',
  });
  fs.createReadStream(resolved).pipe(res);
  return true;
}

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const method = (req.method || 'GET').toUpperCase();
  const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
  const pathname = parsedUrl.pathname;

  try {
    if (method === 'GET' && pathname === '/api/setup/status') {
      const refresh = parsedUrl.searchParams.get('refresh') === '1' || parsedUrl.searchParams.get('refresh') === 'true';
      const payload = await buildStatusPayload(refresh);
      sendJson(res, 200, payload);
      return;
    }

    if (method === 'POST' && pathname === '/api/setup/test-mongo') {
      const body = await readJsonBody(req);
      const uri = String(body.uri ?? body.mongoUrl ?? '').trim();
      if (!uri) {
        sendJson(res, 400, { ok: false, error: '请输入有效的 MongoDB 连接地址 (MONGO_URL)' });
        return;
      }
      const result = await probeMongoUri(uri, { timeoutMs: 2500, source: 'custom' });
      sendJson(res, 200, result);
      return;
    }

    if (method === 'POST' && pathname === '/api/setup/save-mongo') {
      const body = await readJsonBody(req);
      const uri = String(body.uri ?? body.mongoUrl ?? '').trim();
      if (!uri) {
        sendJson(res, 400, { ok: false, saved: false, error: '请输入有效的 MongoDB 连接地址 (MONGO_URL)' });
        return;
      }

      const probe = await probeMongoUri(uri, { timeoutMs: 2500, source: 'config' });
      if (!probe.ok) {
        sendJson(res, 400, {
          ok: false,
          saved: false,
          error: probe.error || '无法连接到该 MongoDB 地址',
          mongo: probe,
        });
        return;
      }

      const appDataDir = getAppDataDir();
      saveMongoUrlConfig(probe.uri, appDataDir);
      lastMongoStatus = probe;
      const status = await buildStatusPayload(false);
      sendJson(res, 200, {
        ok: true,
        saved: true,
        ...status,
      });
      return;
    }

    if (method === 'GET' && tryServeStatic(pathname, res)) {
      return;
    }

    sendJson(res, 404, { ok: false, error: `Not found: ${method} ${pathname}` });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    sendJson(res, 500, { ok: false, error: message });
  }
}

const server = http.createServer((req, res) => {
  void handleRequest(req, res);
});

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[novu-backend] received ${signal}, shutting down...`);

  const forceTimer = setTimeout(() => {
    process.exit(0);
  }, 2000);
  forceTimer.unref();

  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });

  if (redisHandle) {
    await redisHandle.stop();
  }

  clearTimeout(forceTimer);
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

async function main(): Promise<void> {
  await initInfrastructure();

  // In Dopame OS, ACDE_APP_SOCKETS is set and acde-listen.js rewrites listen(PORT) to a unix socket.
  // Outside Dopame OS (local self-test), bind 127.0.0.1 on a dynamic free port (0) unless PORT is explicitly provided.
  const listenPort = process.env.PORT
    ? Number.parseInt(process.env.PORT, 10)
    : process.env.ACDE_APP_SOCKETS
      ? 3000
      : 0;

  server.listen(listenPort, '127.0.0.1', () => {
    const addr = server.address();
    const port = addr && typeof addr !== 'string' ? addr.port : listenPort;
    console.log(`NOVU_GATEWAY_READY:http://127.0.0.1:${port}`);
  });
}

void main();
