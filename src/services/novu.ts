import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { allocateFreePort, getAppDataDir } from './redis.ts';
import { loadOrCreateSecrets } from './secrets.ts';

export type NovuServiceKey = 'api' | 'worker' | 'ws';
export type NovuServiceState = 'stopped' | 'starting' | 'running' | 'error';

export interface NovuServiceStatus {
  name: NovuServiceKey;
  state: NovuServiceState;
  ok: boolean;
  host: '127.0.0.1';
  port?: number;
  pid?: number;
  startedAt?: string;
  readyMs?: number;
  probeLatencyMs?: number;
  error?: string;
  recentLogs?: string[];
}

export interface StartNovuOptions {
  mongoUrl: string;
  redisHost: string;
  redisPort: number;
  frontBaseUrl: string;
  appDataDir?: string;
  runtimeBin?: string;
}

const THIS_DIR =
  typeof import.meta.dirname === 'string'
    ? import.meta.dirname
    : path.dirname(fileURLToPath(import.meta.url));

export function resolveNovuVendorDir(): string {
  const candidates = [
    process.env.NOVU_VENDOR_DIR,
    path.resolve(THIS_DIR, '../vendor/novu'),
    path.resolve(THIS_DIR, '../../vendor/novu'),
    path.resolve(THIS_DIR, './vendor/novu'),
  ].filter((v): v is string => Boolean(v));

  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'api/dist/main.js'))) {
      return c;
    }
  }
  return candidates[0] || path.resolve(THIS_DIR, '../vendor/novu');
}

export function resolveJsRuntimeBinary(explicit?: string): string {
  if (explicit && fs.existsSync(explicit)) return explicit;
  if (process.env.NOVU_RUNTIME_BIN && fs.existsSync(process.env.NOVU_RUNTIME_BIN)) {
    return process.env.NOVU_RUNTIME_BIN;
  }

  // If currently running under Bun, reuse exact process.execPath!
  if (typeof (globalThis as any).Bun !== 'undefined' && process.execPath && fs.existsSync(process.execPath)) {
    return process.execPath;
  }

  const home = os.homedir();
  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const candidates = [
    ...pathDirs.map((d) => path.join(d, 'bun')),
    path.join(home, '.bun/bin/bun'),
    '/usr/local/bin/bun',
    '/usr/bin/bun',
    process.execPath,
  ];

  for (const c of candidates) {
    try {
      fs.accessSync(c, fs.constants.X_OK);
      return c;
    } catch {
      // next
    }
  }
  return process.execPath;
}

/**
 * Build an isolated environment for Novu child processes so acde-listen.js preload
 * and Dopame socket variables NEVER leak into child TCP services.
 */
function buildCleanChildEnv(overrides: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  const blockedKeys = new Set([
    'ACDE_APP_SOCKETS',
    'ACDE_APP_CHANNEL',
    'ACDE_LISTEN_SOCKET',
    'NODE_OPTIONS',
    'BUN_OPTIONS',
    'BUN_PRELOAD',
    'PORT',
    'BUN_PORT',
    'NODE_PORT',
  ]);

  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    if (blockedKeys.has(k)) continue;
    env[k] = v;
  }

  return { ...env, ...overrides };
}

async function httpProbe(
  port: number,
  urlPath: string,
  timeoutMs = 1200
): Promise<{ statusCode: number; body: string } | null> {
  return await new Promise((resolve) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: urlPath,
        method: 'GET',
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      resolve(null);
    });
    req.on('error', () => resolve(null));
    req.end();
  });
}

async function tcpProbe(port: number, timeoutMs = 800): Promise<boolean> {
  return await new Promise((resolve) => {
    const sock = net.createConnection({ host: '127.0.0.1', port });
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sock.destroy();
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    sock.once('connect', () => finish(true));
    sock.once('error', () => finish(false));
  });
}

interface ManagedProcess {
  key: NovuServiceKey;
  child: ChildProcess | null;
  port?: number;
  state: NovuServiceState;
  startedAt?: string;
  readyMs?: number;
  error?: string;
  logs: string[];
  exited: boolean;
  exitPromise: Promise<void>;
}

export class NovuOrchestrator {
  private processes: Record<NovuServiceKey, ManagedProcess>;
  private vendorDir: string;
  private startSequenceId = 0;
  private lastStartPromise: Promise<void> | null = null;
  private currentFrontBaseUrl = 'http://acde.local';

  constructor(vendorDir?: string) {
    this.vendorDir = vendorDir || resolveNovuVendorDir();
    this.processes = {
      api: this.createEmpty('api'),
      worker: this.createEmpty('worker'),
      ws: this.createEmpty('ws'),
    };
  }

  private createEmpty(key: NovuServiceKey): ManagedProcess {
    return {
      key,
      child: null,
      state: 'stopped',
      logs: [],
      exited: true,
      exitPromise: Promise.resolve(),
    };
  }

  getDashboardDir(): string {
    return path.join(this.vendorDir, 'dashboard');
  }

  getApiPort(): number | undefined {
    const p = this.processes.api;
    return p.state === 'running' && !p.exited ? p.port : undefined;
  }

  getWsPort(): number | undefined {
    const p = this.processes.ws;
    return p.state === 'running' && !p.exited ? p.port : undefined;
  }

  isCoreReady(): boolean {
    return (
      this.processes.api.state === 'running' &&
      !this.processes.api.exited &&
      this.processes.worker.state === 'running' &&
      !this.processes.worker.exited &&
      this.processes.ws.state === 'running' &&
      !this.processes.ws.exited
    );
  }

  isStarting(): boolean {
    return (
      this.processes.api.state === 'starting' ||
      this.processes.worker.state === 'starting' ||
      this.processes.ws.state === 'starting'
    );
  }

  getStatuses(): Record<NovuServiceKey, NovuServiceStatus> {
    const mapOne = (p: ManagedProcess): NovuServiceStatus => ({
      name: p.key,
      state: p.state,
      ok: p.state === 'running' && !p.exited,
      host: '127.0.0.1',
      port: p.port,
      pid: p.child?.pid,
      startedAt: p.startedAt,
      readyMs: p.readyMs,
      error: p.error,
      recentLogs: p.logs.slice(-12),
    });

    return {
      api: mapOne(this.processes.api),
      worker: mapOne(this.processes.worker),
      ws: mapOne(this.processes.ws),
    };
  }

  async liveHealthCheck(): Promise<Record<NovuServiceKey, NovuServiceStatus>> {
    const statuses = this.getStatuses();
    if (statuses.api.ok && statuses.api.port) {
      const t0 = Date.now();
      const res = await httpProbe(statuses.api.port, '/v1/health-check', 1000);
      statuses.api.probeLatencyMs = Date.now() - t0;
      if (!res || res.statusCode !== 200) {
        statuses.api.ok = false;
        statuses.api.error = `Health check failed (${res ? `HTTP ${res.statusCode}` : 'no response'})`;
      }
    }
    if (statuses.worker.ok && statuses.worker.port) {
      const t0 = Date.now();
      const ok = await tcpProbe(statuses.worker.port, 800);
      statuses.worker.probeLatencyMs = Date.now() - t0;
      if (!ok) {
        statuses.worker.ok = false;
        statuses.worker.error = 'Worker port unreachable';
      }
    }
    if (statuses.ws.ok && statuses.ws.port) {
      const t0 = Date.now();
      const res = await httpProbe(statuses.ws.port, '/socket.io/?EIO=4&transport=polling', 1000);
      statuses.ws.probeLatencyMs = Date.now() - t0;
      if (!res || res.statusCode !== 200 || !res.body.includes('"sid"')) {
        statuses.ws.ok = false;
        statuses.ws.error = `Socket.IO handshake failed (${res ? `HTTP ${res.statusCode}` : 'no response'})`;
      }
    }
    return statuses;
  }

  private async stopOne(key: NovuServiceKey, timeoutMs = 1500): Promise<void> {
    const proc = this.processes[key];
    if (!proc.child || proc.exited) {
      proc.state = 'stopped';
      proc.port = undefined;
      return;
    }

    const child = proc.child;
    try {
      child.kill('SIGTERM');
    } catch {
      // ignore
    }

    const timer = setTimeout(() => {
      if (!proc.exited) {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }
    }, timeoutMs);
    timer.unref();

    await proc.exitPromise;
    clearTimeout(timer);
    proc.child = null;
    proc.state = 'stopped';
    proc.port = undefined;
  }

  async stopAll(perServiceTimeoutMs = 700): Promise<void> {
    this.startSequenceId++;
    // Ordered shutdown: ws -> worker -> api
    await this.stopOne('ws', perServiceTimeoutMs);
    await this.stopOne('worker', perServiceTimeoutMs);
    await this.stopOne('api', perServiceTimeoutMs);
  }

  private spawnService(
    key: NovuServiceKey,
    runtimeBin: string,
    port: number,
    env: Record<string, string>
  ): ManagedProcess {
    const serviceDir = path.join(this.vendorDir, key);
    const entryFile = path.join(serviceDir, 'dist', 'main.js');
    if (!fs.existsSync(entryFile)) {
      throw new Error(`Missing Novu ${key} entrypoint: ${entryFile}`);
    }

    const proc: ManagedProcess = {
      key,
      child: null,
      port,
      state: 'starting',
      startedAt: new Date().toISOString(),
      logs: [],
      exited: false,
      exitPromise: Promise.resolve(),
    };

    const pushLog = (chunk: unknown) => {
      const text = String(chunk ?? '').trim();
      if (!text) return;
      for (const line of text.split(/\r?\n/)) {
        if (!line.trim()) continue;
        proc.logs.push(line.slice(0, 400));
        if (proc.logs.length > 40) proc.logs.shift();
      }
    };

    const child = spawn(runtimeBin, [entryFile], {
      cwd: serviceDir,
      env: buildCleanChildEnv(env),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    proc.child = child;

    child.stdout?.on('data', pushLog);
    child.stderr?.on('data', pushLog);

    proc.exitPromise = new Promise<void>((resolve) => {
      child.once('exit', (code, signal) => {
        proc.exited = true;
        if (proc.state === 'running' || proc.state === 'starting') {
          proc.state = 'error';
          proc.error = `Exited unexpectedly (code=${code ?? 'null'}, signal=${signal ?? 'null'})`;
        }
        resolve();
      });
      child.once('error', (err) => {
        proc.exited = true;
        proc.state = 'error';
        proc.error = err.message;
        resolve();
      });
    });

    this.processes[key] = proc;
    return proc;
  }

  private async waitReady(
    proc: ManagedProcess,
    checkFn: () => Promise<boolean>,
    timeoutMs: number,
    seqId: number
  ): Promise<void> {
    const start = Date.now();
    const deadline = start + timeoutMs;
    while (Date.now() < deadline) {
      if (seqId !== this.startSequenceId) {
        throw new Error(`Start sequence superseded while waiting for ${proc.key}`);
      }
      if (proc.exited) {
        const tail = proc.logs.slice(-6).join(' | ');
        throw new Error(`Novu ${proc.key} exited during boot: ${proc.error || tail}`);
      }
      if (await checkFn()) {
        proc.state = 'running';
        proc.readyMs = Date.now() - start;
        proc.error = undefined;
        return;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    proc.state = 'error';
    proc.error = `Timed out waiting for ${proc.key} readiness after ${timeoutMs}ms`;
    throw new Error(`${proc.error}. Logs: ${proc.logs.slice(-5).join(' | ')}`);
  }

  async startAll(options: StartNovuOptions): Promise<void> {
    await this.stopAll(700);
    const seqId = ++this.startSequenceId;
    this.currentFrontBaseUrl = options.frontBaseUrl;

    const appDataDir = getAppDataDir(options.appDataDir);
    const secrets = loadOrCreateSecrets(appDataDir);
    const runtimeBin = resolveJsRuntimeBinary(options.runtimeBin);

    const apiPort = await allocateFreePort();
    let workerPort = await allocateFreePort();
    while (workerPort === apiPort) workerPort = await allocateFreePort();
    let wsPort = await allocateFreePort();
    while (wsPort === apiPort || wsPort === workerPort) wsPort = await allocateFreePort();

    const apiRootUrl = `http://127.0.0.1:${apiPort}`;

    const commonEnv: Record<string, string> = {
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      LOG_LEVEL: 'info',
      IS_SELF_HOSTED: 'true',
      IS_V2_ENABLED: 'true',
      NOVU_ENTERPRISE: 'false',
      DISABLE_USER_REGISTRATION: 'false',
      MONGO_URL: options.mongoUrl,
      MONGO_AUTO_CREATE_INDEXES: 'true',
      MONGO_MIN_POOL_SIZE: '2',
      MONGO_MAX_POOL_SIZE: '15',
      REDIS_HOST: options.redisHost,
      REDIS_PORT: String(options.redisPort),
      REDIS_DB_INDEX: '2',
      REDIS_SKIP_VERSION_CHECK: 'true',
      QUEUE_BACKEND: 'bullmq',
      NEW_RELIC_ENABLED: 'false',
      NEW_RELIC_NO_CONFIG_FILE: 'true',
      SENTRY_DSN: '',
      ENABLE_OTEL: 'false',
      ENABLE_OTEL_LOGS: 'false',
      IS_API_RATE_LIMITING_ENABLED: 'false',
      IS_API_IDEMPOTENCY_ENABLED: 'false',
      FRONT_BASE_URL: this.currentFrontBaseUrl,
      DASHBOARD_URL: this.currentFrontBaseUrl,
      WIDGET_BASE_URL: this.currentFrontBaseUrl,
      API_ROOT_URL: apiRootUrl,
      JWT_SECRET: secrets.JWT_SECRET,
      STORE_ENCRYPTION_KEY: secrets.STORE_ENCRYPTION_KEY,
      NOVU_SECRET_KEY: secrets.NOVU_SECRET_KEY,
    };

    // 1. Start API and wait until GET /v1/health-check returns 200
    console.log(`[novu-orchestrator] starting api on 127.0.0.1:${apiPort} using ${runtimeBin}`);
    const apiProc = this.spawnService('api', runtimeBin, apiPort, {
      ...commonEnv,
      PORT: String(apiPort),
    });

    await this.waitReady(
      apiProc,
      async () => {
        const res = await httpProbe(apiPort, '/v1/health-check', 1000);
        return Boolean(res && res.statusCode === 200);
      },
      90000,
      seqId
    );
    console.log(`[novu-orchestrator] api ready in ${apiProc.readyMs}ms (pid=${apiProc.child?.pid})`);

    // 2. Start worker and ws in parallel once api is healthy
    console.log(
      `[novu-orchestrator] starting worker (127.0.0.1:${workerPort}) & ws (127.0.0.1:${wsPort})`
    );
    const workerProc = this.spawnService('worker', runtimeBin, workerPort, {
      ...commonEnv,
      PORT: String(workerPort),
    });
    const wsProc = this.spawnService('ws', runtimeBin, wsPort, {
      ...commonEnv,
      PORT: String(wsPort),
    });

    await Promise.all([
      this.waitReady(
        workerProc,
        async () => {
          const res = await httpProbe(workerPort, '/v1/health-check', 1000);
          if (res && res.statusCode >= 200 && res.statusCode < 500) return true;
          return await tcpProbe(workerPort, 600);
        },
        60000,
        seqId
      ),
      this.waitReady(
        wsProc,
        async () => {
          const res = await httpProbe(wsPort, '/socket.io/?EIO=4&transport=polling', 1000);
          return Boolean(res && res.statusCode === 200 && res.body.includes('"sid"'));
        },
        60000,
        seqId
      ),
    ]);

    console.log(
      `[novu-orchestrator] worker ready in ${workerProc.readyMs}ms (pid=${workerProc.child?.pid}), ws ready in ${wsProc.readyMs}ms (pid=${wsProc.child?.pid})`
    );
  }

  triggerStart(options: StartNovuOptions): Promise<void> {
    const p = this.startAll(options).catch((err) => {
      console.error(`[novu-orchestrator] start failed: ${err instanceof Error ? err.message : String(err)}`);
    });
    this.lastStartPromise = p;
    return p;
  }

  getLastStartPromise(): Promise<void> | null {
    return this.lastStartPromise;
  }
}
