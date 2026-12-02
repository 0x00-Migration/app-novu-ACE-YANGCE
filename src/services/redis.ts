import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface RedisHandle {
  host: '127.0.0.1';
  port: number;
  pid: number;
  dataDir: string;
  binaryPath: string;
  startedAt: string;
  isRunning: () => boolean;
  ping: (timeoutMs?: number) => Promise<{ ok: boolean; latencyMs: number; error?: string }>;
  stop: () => Promise<void>;
}

export interface StartRedisOptions {
  appDataDir?: string;
  binaryPath?: string;
  readyTimeoutMs?: number;
  shutdownTimeoutMs?: number;
}

const THIS_DIR =
  typeof import.meta.dirname === 'string'
    ? import.meta.dirname
    : path.dirname(fileURLToPath(import.meta.url));

export function getAppDataDir(explicitDir?: string): string {
  const dir = explicitDir || process.env.ACDE_APP_DATA || process.cwd();
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function resolveRedisBinary(explicitPath?: string): string {
  if (explicitPath && fs.existsSync(explicitPath)) {
    return explicitPath;
  }
  if (process.env.REDIS_BIN && fs.existsSync(process.env.REDIS_BIN)) {
    return process.env.REDIS_BIN;
  }

  const candidates: string[] = [];

  if (process.platform === 'linux' && process.arch === 'x64') {
    // Support both unbundled src/services/redis.ts (../../vendor/...) and bundled .acde/backend/src/server.js (../vendor/...)
    candidates.push(
      path.resolve(THIS_DIR, '../vendor/redis/linux-x86_64/redis-server'),
      path.resolve(THIS_DIR, '../../vendor/redis/linux-x86_64/redis-server'),
      path.resolve(THIS_DIR, './vendor/redis/linux-x86_64/redis-server')
    );
  }

  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    candidates.push(path.join(dir, 'redis-server'));
  }

  const home = os.homedir();
  candidates.push(
    path.join(home, '.local/bin/redis-server'),
    '/opt/homebrew/bin/redis-server',
    '/usr/local/bin/redis-server',
    '/usr/bin/redis-server'
  );

  for (const candidate of candidates) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // try next candidate
    }
  }

  throw new Error(
    `Could not find an executable redis-server binary for ${process.platform}/${process.arch}. Checked: ${candidates.slice(0, 6).join(', ')}`
  );
}

async function isTcpPortFree(port: number): Promise<boolean> {
  return await new Promise<boolean>((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    let settled = false;
    const done = (free: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(free);
    };
    const timer = setTimeout(() => done(false), 250);
    socket.once('connect', () => done(false));
    socket.once('error', (err: NodeJS.ErrnoException) => {
      done(err.code === 'ECONNREFUSED');
    });
  });
}

export async function allocateFreePort(): Promise<number> {
  // Outside Dopame OS (no acde-listen.js preload), let the OS kernel assign port 0 directly.
  if (!process.env.ACDE_APP_SOCKETS) {
    const kernelPort = await new Promise<number>((resolve, reject) => {
      const server = net.createServer();
      server.unref();
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        const port = addr && typeof addr !== 'string' ? addr.port : 0;
        server.close((closeErr) => {
          if (closeErr) reject(closeErr);
          else resolve(port);
        });
      });
    });
    if (kernelPort > 0) return kernelPort;
  }

  // Inside Dopame OS, acde-listen.js intercepts listen(0) onto a Unix socket,
  // so select a random ephemeral port on 127.0.0.1 and verify it is unused.
  for (let attempt = 0; attempt < 30; attempt++) {
    const candidate = 32768 + Math.floor(Math.random() * 28000);
    if (await isTcpPortFree(candidate)) {
      return candidate;
    }
  }
  throw new Error('Failed to allocate a free TCP port on 127.0.0.1');
}

function encodeRespCommand(args: string[]): Buffer {
  const parts: string[] = [`*${args.length}\r\n`];
  for (const arg of args) {
    const byteLen = Buffer.byteLength(arg, 'utf8');
    parts.push(`$${byteLen}\r\n${arg}\r\n`);
  }
  return Buffer.from(parts.join(''), 'utf8');
}

export async function sendRedisCommand(
  host: string,
  port: number,
  args: string[],
  timeoutMs = 1500
): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    let raw = '';

    const finish = (err: Error | null, value?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (err) reject(err);
      else resolve(value ?? '');
    };

    const timer = setTimeout(() => {
      finish(new Error(`Redis command ${args[0]} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    socket.once('error', (err) => finish(err));
    socket.once('connect', () => {
      socket.write(encodeRespCommand(args));
    });
    socket.on('data', (chunk) => {
      raw += chunk.toString('utf8');
      if (raw.startsWith('+') || raw.startsWith('-') || raw.startsWith(':')) {
        const idx = raw.indexOf('\r\n');
        if (idx !== -1) {
          const line = raw.slice(0, idx);
          if (line.startsWith('-')) {
            finish(new Error(`Redis error: ${line.slice(1)}`));
          } else {
            finish(null, line.slice(1));
          }
        }
      } else if (raw.startsWith('$')) {
        const firstCrlf = raw.indexOf('\r\n');
        if (firstCrlf !== -1) {
          const len = Number.parseInt(raw.slice(1, firstCrlf), 10);
          if (len === -1) {
            finish(null, '');
            return;
          }
          const bodyStart = firstCrlf + 2;
          if (Buffer.byteLength(raw.slice(bodyStart), 'utf8') >= len + 2) {
            finish(null, raw.slice(bodyStart, bodyStart + len));
          }
        }
      }
    });
  });
}

export async function pingRedis(
  host: string,
  port: number,
  timeoutMs = 1500
): Promise<{ ok: boolean; latencyMs: number; error?: string }> {
  const start = Date.now();
  try {
    const resp = await sendRedisCommand(host, port, ['PING'], timeoutMs);
    const latencyMs = Date.now() - start;
    if (resp === 'PONG') {
      return { ok: true, latencyMs };
    }
    return { ok: false, latencyMs, error: `Unexpected PING response: ${resp}` };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - start,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function startEmbeddedRedis(options: StartRedisOptions = {}): Promise<RedisHandle> {
  const appDataDir = getAppDataDir(options.appDataDir);
  const dataDir = path.join(appDataDir, 'redis');
  fs.mkdirSync(dataDir, { recursive: true });

  const binaryPath = resolveRedisBinary(options.binaryPath);
  const port = await allocateFreePort();
  const readyTimeoutMs = options.readyTimeoutMs ?? 5000;
  const shutdownTimeoutMs = options.shutdownTimeoutMs ?? 1800;

  const args = [
    '--bind',
    '127.0.0.1',
    '--port',
    String(port),
    '--dir',
    dataDir,
    '--daemonize',
    'no',
    '--protected-mode',
    'yes',
    '--appendonly',
    'yes',
    '--appendfilename',
    'appendonly.aof',
    '--save',
    '60',
    '1',
    '--loglevel',
    'warning',
  ];

  const child: ChildProcess = spawn(binaryPath, args, {
    cwd: dataDir,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let exited = false;
  let exitInfo = '';
  const stderrChunks: string[] = [];

  child.stderr?.on('data', (chunk) => {
    stderrChunks.push(chunk.toString('utf8'));
    if (stderrChunks.length > 20) stderrChunks.shift();
  });
  child.stdout?.on('data', (chunk) => {
    stderrChunks.push(chunk.toString('utf8'));
    if (stderrChunks.length > 20) stderrChunks.shift();
  });

  const exitPromise = new Promise<void>((resolve) => {
    child.once('exit', (code, signal) => {
      exited = true;
      exitInfo = `code=${code ?? 'null'} signal=${signal ?? 'null'}`;
      resolve();
    });
    child.once('error', (err) => {
      exited = true;
      exitInfo = `error=${err.message}`;
      resolve();
    });
  });

  const stop = async (): Promise<void> => {
    if (exited) return;
    try {
      child.kill('SIGTERM');
    } catch {
      return;
    }
    const timer = setTimeout(() => {
      if (!exited) {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
    }, shutdownTimeoutMs);
    timer.unref();
    await exitPromise;
    clearTimeout(timer);
  };

  // Wait for active PING -> PONG readiness
  const deadline = Date.now() + readyTimeoutMs;
  let lastErr = 'Redis did not respond to PING';
  while (Date.now() < deadline) {
    if (exited) {
      throw new Error(
        `Embedded redis-server exited prematurely (${exitInfo}): ${stderrChunks.join('').trim()}`
      );
    }
    const res = await pingRedis('127.0.0.1', port, 400);
    if (res.ok) {
      return {
        host: '127.0.0.1',
        port,
        pid: child.pid ?? -1,
        dataDir,
        binaryPath,
        startedAt: new Date().toISOString(),
        isRunning: () => !exited,
        ping: (ms?: number) => pingRedis('127.0.0.1', port, ms),
        stop,
      };
    }
    lastErr = res.error ?? lastErr;
    await new Promise((r) => setTimeout(r, 80));
  }

  await stop();
  throw new Error(
    `Embedded redis-server failed readiness check on 127.0.0.1:${port} within ${readyTimeoutMs}ms: ${lastErr}`
  );
}
