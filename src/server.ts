import fs from 'node:fs';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleActionBridge } from './services/actions-bridge.ts';
import {
  getConfigFilePath,
  probeMongoUri,
  resolveAndProbeMongo,
  saveMongoUrlConfig,
  type MongoProbeResult,
} from './services/mongo.ts';
import { NovuOrchestrator, resolveNovuVendorDir } from './services/novu.ts';
import { getAppDataDir, startEmbeddedRedis, type RedisHandle } from './services/redis.ts';
import { getSecretsFilePath, loadOrCreateSecrets } from './services/secrets.ts';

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
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};

let redisHandle: RedisHandle | null = null;
let redisError: string | null = null;
let lastMongoStatus: MongoProbeResult | null = null;
let gatewayOrigin = process.env.FRONT_BASE_URL || (process.env.ACDE_APP_SOCKETS ? 'http://acde.local' : 'http://127.0.0.1:3000');
let shuttingDown = false;

const orchestrator = new NovuOrchestrator(resolveNovuVendorDir());

function resolveSetupAssetPath(rel: string): string | null {
  const candidates = [
    path.resolve(PROJECT_ROOT, rel),
    path.resolve(THIS_DIR, '..', rel),
    path.resolve(THIS_DIR, rel),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) {
      return c;
    }
  }
  return null;
}

function getRequestOrigin(req: IncomingMessage): string {
  const protoHeader = req.headers['x-forwarded-proto'];
  const proto = typeof protoHeader === 'string' && protoHeader ? protoHeader.split(',')[0]!.trim() : 'http';
  const host = req.headers.host;
  if (host) return `${proto}://${host}`;
  return gatewayOrigin;
}

function startNovuIfReady(): void {
  if (!lastMongoStatus?.ok || !redisHandle?.isRunning()) return;
  const mongoUrl = lastMongoStatus.uri;
  console.log(`[novu-backend] MongoDB & Redis ready — launching Novu api/worker/ws...`);
  void orchestrator.triggerStart({
    mongoUrl,
    redisHost: redisHandle.host,
    redisPort: redisHandle.port,
    frontBaseUrl: gatewayOrigin,
    appDataDir: getAppDataDir(),
  });
}

async function initInfrastructure(): Promise<void> {
  const appDataDir = getAppDataDir();
  console.log(`[novu-backend] starting with ACDE_APP_DATA=${appDataDir}`);

  // 1. Ensure secrets are generated & persisted
  const secrets = loadOrCreateSecrets(appDataDir);
  console.log(
    `[novu-backend] secrets ready at ${getSecretsFilePath(appDataDir)} (STORE_ENCRYPTION_KEY len=${secrets.STORE_ENCRYPTION_KEY.length})`
  );

  // 2. Start embedded Redis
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

  // 3. Probe external MongoDB safely — never crash if unavailable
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
  const secretsFilePath = getSecretsFilePath(appDataDir);

  if (refreshMongo || !lastMongoStatus) {
    const prevOk = Boolean(lastMongoStatus?.ok);
    lastMongoStatus = await resolveAndProbeMongo({ appDataDir, timeoutMs: 2500 });
    if (!prevOk && lastMongoStatus.ok && !orchestrator.isCoreReady() && !orchestrator.isStarting()) {
      startNovuIfReady();
    }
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

  const services = await orchestrator.liveHealthCheck();
  const mongoOk = Boolean(lastMongoStatus?.ok);
  const coreReady = Boolean(services.api.ok && services.worker.ok && services.ws.ok);
  const allReady = mongoOk && redisStatus.ok && coreReady;

  return {
    app: 'novu',
    phase: 'phase-4',
    runtime:
      typeof (globalThis as any).Bun !== 'undefined'
        ? `bun/${(globalThis as any).Bun.version}`
        : `node/${process.version}`,
    origin: gatewayOrigin,
    appDataDir,
    configFilePath,
    secretsFilePath,
    secretsReady: fs.existsSync(secretsFilePath),
    mongo: lastMongoStatus,
    redis: redisStatus,
    services,
    infraReady: mongoOk && redisStatus.ok,
    novuStarting: orchestrator.isStarting(),
    novuReady: allReady,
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

function serveFile(filePath: string, res: ServerResponse): void {
  const ext = path.extname(filePath).toLowerCase();
  const data = fs.readFileSync(filePath);
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Content-Length': String(data.length),
    'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=3600',
  });
  res.end(data);
}

function isAcdeRuntimeRequest(req: IncomingMessage): boolean {
  if (process.env.ACDE_APP_SOCKETS) return true;
  const host = String(req.headers.host || '').toLowerCase();
  return host === 'acde.local' || host.startsWith('acde.local:');
}

const ACDE_ACTIONS_SCRIPT_TAG = '<script type="module" src="/_playground/acde-actions.js"></script>';

function injectBeforeBodyClose(html: string, snippet: string): string {
  if (html.includes('</body>')) {
    return html.replace('</body>', `${snippet}</body>`);
  }
  return html + snippet;
}

function serveSetupPage(req: IncomingMessage, res: ServerResponse): void {
  const htmlPath = resolveSetupAssetPath('index.html');
  if (!htmlPath) {
    sendJson(res, 500, { ok: false, error: 'Setup index.html not found' });
    return;
  }
  let html = fs
    .readFileSync(htmlPath, 'utf8')
    .replace('./src/styles.css', '/_setup/styles.css')
    .replace('./src/main.js', '/_setup/main.js');
  if (isAcdeRuntimeRequest(req)) {
    html = injectBeforeBodyClose(html, `\n${ACDE_ACTIONS_SCRIPT_TAG}\n`);
  }
  res.writeHead(200, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(html);
}

function servePlayground(req: IncomingMessage, pathname: string, res: ServerResponse): boolean {
  const playgroundDir = path.join(orchestrator.getDashboardDir(), '_playground');
  if (!fs.existsSync(path.join(playgroundDir, 'index.html'))) {
    return false;
  }

  let rel = pathname.replace(/^\/_playground\/?/, '');
  if (!rel) rel = 'index.html';
  const target = path.resolve(playgroundDir, rel);
  if (target !== playgroundDir && !target.startsWith(playgroundDir + path.sep)) {
    return false;
  }
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    return false;
  }
  if (rel === 'index.html') {
    let html = fs.readFileSync(target, 'utf8');
    if (isAcdeRuntimeRequest(req)) {
      html = injectBeforeBodyClose(html, `\n${ACDE_ACTIONS_SCRIPT_TAG}\n`);
    }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(html);
    return true;
  }
  serveFile(target, res);
  return true;
}

const DASHBOARD_QUICK_NAV_SNIPPET = `
<style id="dopame-quick-nav-style">
#dopame-quick-nav {
  position: fixed;
  right: 16px;
  bottom: 14px;
  z-index: 9999;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  background: rgba(15, 23, 42, 0.92);
  color: #f8fafc;
  border: 1px solid rgba(148, 163, 184, 0.35);
  border-radius: 999px;
  box-shadow: 0 8px 24px rgba(15, 23, 42, 0.28);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  font-size: 12.5px;
  line-height: 1.2;
  backdrop-filter: blur(8px);
}
#dopame-quick-nav a,
#dopame-quick-nav button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border-radius: 999px;
  color: #f8fafc;
  text-decoration: none;
  font-weight: 600;
  font-size: 12.5px;
  font-family: inherit;
  border: none;
  cursor: pointer;
  transition: background 0.15s ease;
}
#dopame-quick-nav a.dopame-nav-primary {
  background: #4f46e5;
  color: #ffffff;
}
#dopame-quick-nav a.dopame-nav-primary:hover {
  background: #4338ca;
}
#dopame-quick-nav a.dopame-nav-secondary {
  background: rgba(255, 255, 255, 0.1);
}
#dopame-quick-nav a.dopame-nav-secondary:hover {
  background: rgba(255, 255, 255, 0.2);
}
#dopame-quick-nav button.dopame-nav-lang {
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(148, 163, 184, 0.35);
  padding: 4px 9px;
  font-size: 11.5px;
}
#dopame-quick-nav button.dopame-nav-lang:hover {
  background: rgba(255, 255, 255, 0.18);
}
#dopame-quick-nav .dopame-lang-opt {
  opacity: 0.6;
}
#dopame-quick-nav .dopame-lang-opt.is-active {
  opacity: 1;
  color: #ffffff;
  text-decoration: underline;
  text-underline-offset: 2px;
}
</style>
<nav id="dopame-quick-nav" role="navigation" aria-label="Dopame OS 快捷导航">
  <a id="dopame-nav-playground" href="/_playground" class="dopame-nav-primary" aria-label="打开站内信测试台">站内信测试台</a>
  <a id="dopame-nav-setup" href="/_setup" class="dopame-nav-secondary" aria-label="查看五服务状态与配置">服务状态与配置</a>
  <button id="dopame-lang-toggle" type="button" class="dopame-nav-lang" aria-label="切换界面语言至 English（当前：中文）">
    <span class="dopame-lang-opt is-active" data-lang-opt="zh">中文</span>
    <span aria-hidden="true">/</span>
    <span class="dopame-lang-opt" data-lang-opt="en">EN</span>
  </button>
</nav>
<script id="dopame-a11y-enhancer">
(function () {
  var LANG_KEY = 'dopame_novu_lang';
  function normalizeLang(v) {
    return String(v || '').toLowerCase().startsWith('en') ? 'en' : 'zh';
  }
  function resolveLang() {
    try {
      var params = new URLSearchParams(window.location.search);
      var q = params.get('lang');
      if (q === 'en' || q === 'zh') {
        window.localStorage.setItem(LANG_KEY, q);
        return q;
      }
      var saved = window.localStorage.getItem(LANG_KEY);
      if (saved === 'en' || saved === 'zh') return saved;
    } catch (e) {}
    return 'zh';
  }
  var currentLang = resolveLang();
  function applyQuickNavLang(lang) {
    currentLang = normalizeLang(lang);
    var nav = document.getElementById('dopame-quick-nav');
    var pgLink = document.getElementById('dopame-nav-playground');
    var setupLink = document.getElementById('dopame-nav-setup');
    var langBtn = document.getElementById('dopame-lang-toggle');
    if (nav) {
      nav.setAttribute('aria-label', currentLang === 'en' ? 'Dopame OS Quick Navigation' : 'Dopame OS 快捷导航');
    }
    if (pgLink) {
      pgLink.textContent = currentLang === 'en' ? 'Inbox Playground' : '站内信测试台';
      pgLink.setAttribute('aria-label', currentLang === 'en' ? 'Open Inbox Playground' : '打开站内信测试台');
    }
    if (setupLink) {
      setupLink.textContent = currentLang === 'en' ? 'Service Health & Setup' : '服务状态与配置';
      setupLink.setAttribute('aria-label', currentLang === 'en' ? 'Open Service Health & Setup' : '查看五服务状态与配置');
    }
    if (langBtn) {
      langBtn.setAttribute(
        'aria-label',
        currentLang === 'en'
          ? 'Switch interface language to Chinese (Current: English)'
          : '切换界面语言至 English（当前：中文）'
      );
      langBtn.setAttribute('data-lang', currentLang);
      var opts = langBtn.querySelectorAll('[data-lang-opt]');
      for (var j = 0; j < opts.length; j++) {
        var opt = opts[j];
        opt.classList.toggle('is-active', opt.getAttribute('data-lang-opt') === currentLang);
      }
    }
  }
  function enhanceA11y() {
    var addBtn = document.querySelector('[data-testid="add-step-menu-button"]');
    if (addBtn && !addBtn.getAttribute('aria-label')) {
      addBtn.setAttribute('aria-label', currentLang === 'en' ? 'Add workflow step' : '添加工作流步骤 (Add workflow step)');
    }
    var buttons = document.querySelectorAll('button');
    for (var i = 0; i < buttons.length; i++) {
      var b = buttons[i];
      if (b.getAttribute('aria-label') || b.getAttribute('aria-labelledby')) continue;
      if ((b.textContent || '').trim()) continue;
      var img = b.querySelector('img[alt]');
      if (img && img.getAttribute('alt')) {
        b.setAttribute('aria-label', (currentLang === 'en' ? 'User menu: ' : '用户菜单: ') + img.getAttribute('alt'));
        continue;
      }
      if (b.querySelector('[data-testid="add-step-menu-button"]')) {
        b.setAttribute('aria-label', currentLang === 'en' ? 'Add workflow step' : '添加工作流步骤');
        continue;
      }
      var title = b.getAttribute('title');
      if (title) {
        b.setAttribute('aria-label', title);
      }
    }
  }
  function initQuickNav() {
    applyQuickNavLang(currentLang);
    enhanceA11y();
    var langBtn = document.getElementById('dopame-lang-toggle');
    if (langBtn && !langBtn.getAttribute('data-bound')) {
      langBtn.setAttribute('data-bound', '1');
      langBtn.addEventListener('click', function () {
        var next = currentLang === 'en' ? 'zh' : 'en';
        try {
          window.localStorage.setItem(LANG_KEY, next);
        } catch (e) {}
        applyQuickNavLang(next);
      });
    }
    window.addEventListener('storage', function (ev) {
      if (ev.key === LANG_KEY && (ev.newValue === 'en' || ev.newValue === 'zh')) {
        applyQuickNavLang(ev.newValue);
      }
    });
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initQuickNav, { once: true });
  } else {
    initQuickNav();
  }
  var mo = new MutationObserver(enhanceA11y);
  mo.observe(document.documentElement, { childList: true, subtree: true });
})();
</script>
`;

function serveDashboard(req: IncomingMessage, pathname: string, res: ServerResponse): boolean {
  const dashboardDir = orchestrator.getDashboardDir();
  if (!fs.existsSync(path.join(dashboardDir, 'index.html'))) {
    return false;
  }

  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  let target = path.resolve(dashboardDir, rel);
  if (!target.startsWith(dashboardDir)) return false;

  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    // Do not SPA-fallback missing static asset paths like /assets/foo.js
    if (pathname.startsWith('/assets/') || pathname.startsWith('/legacy/')) {
      return false;
    }
    target = path.join(dashboardDir, 'index.html');
  }

  if (target.endsWith('index.html')) {
    const origin = getRequestOrigin(req);
    const rawHtml = fs.readFileSync(target, 'utf8');
    const envObj = {
      VITE_SELF_HOSTED: 'true',
      VITE_IS_SELF_HOSTED: 'true',
      VITE_NOVU_ENTERPRISE: 'false',
      VITE_API_HOSTNAME: origin,
      VITE_WEBSOCKET_HOSTNAME: origin,
    };
    const envScript = `<script>window._env_ = ${JSON.stringify(envObj)};</script>\n<script type="module"`;
    // Strip external CDN render-blocking font/preconnect links so Dopame OS desktop WebView paints immediately even offline
    let injected = rawHtml.replace(
      /<link\b[^>]*href="https:\/\/(?:fonts\.googleapis\.com|fonts\.gstatic\.com|use\.typekit\.net|prod-novu-app-bucket\.s3\.us-east-1\.amazonaws\.com)[^"]*"[^>]*>/gi,
      ''
    );
    injected = injected.includes('<script type="module"')
      ? injected.replace('<script type="module"', envScript)
      : injected.replace('</head>', `<script>window._env_ = ${JSON.stringify(envObj)};</script></head>`);

    let footerSnippet = DASHBOARD_QUICK_NAV_SNIPPET;
    if (isAcdeRuntimeRequest(req)) {
      footerSnippet += `\n${ACDE_ACTIONS_SCRIPT_TAG}\n`;
    }
    injected = injectBeforeBodyClose(injected, footerSnippet);

    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(injected);
    return true;
  }

  serveFile(target, res);
  return true;
}

function proxyHttp(req: IncomingMessage, res: ServerResponse, targetPort: number): void {
  const headers: Record<string, string | string[] | undefined> = { ...req.headers };
  const originalHost = req.headers.host || 'acde.local';
  headers['x-forwarded-host'] = originalHost;
  headers['x-forwarded-proto'] = 'http';
  headers.host = `127.0.0.1:${targetPort}`;

  const proxyReq = http.request(
    {
      host: '127.0.0.1',
      port: targetPort,
      path: req.url || '/',
      method: req.method || 'GET',
      headers,
    },
    (proxyRes) => {
      const respHeaders = { ...proxyRes.headers };
      // Ensure same-origin cookies/redirects never leak internal loopback port
      if (typeof respHeaders.location === 'string') {
        respHeaders.location = respHeaders.location.replace(
          new RegExp(`^https?://127\\.0\\.0\\.1:${targetPort}`),
          getRequestOrigin(req)
        );
      }
      res.writeHead(proxyRes.statusCode ?? 502, respHeaders);
      proxyRes.pipe(res);
    }
  );

  proxyReq.on('error', (err) => {
    if (!res.headersSent) {
      sendJson(res, 502, {
        ok: false,
        error: `Upstream proxy error (127.0.0.1:${targetPort}): ${err.message}`,
      });
    } else {
      res.end();
    }
  });

  req.pipe(proxyReq);
}

function isApiProxyPath(pathname: string): boolean {
  return (
    pathname === '/v1' ||
    pathname.startsWith('/v1/') ||
    pathname === '/v2' ||
    pathname.startsWith('/v2/') ||
    pathname.startsWith('/openapi') ||
    pathname === '/api-json' ||
    pathname.startsWith('/api-json/')
  );
}

function isWsProxyPath(pathname: string): boolean {
  return pathname === '/socket.io' || pathname.startsWith('/socket.io/');
}

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const method = (req.method || 'GET').toUpperCase();
  const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
  const pathname = parsedUrl.pathname;

  try {
    // 1. Setup & Health Control APIs
    if (method === 'GET' && pathname === '/api/setup/status') {
      const refresh =
        parsedUrl.searchParams.get('refresh') === '1' || parsedUrl.searchParams.get('refresh') === 'true';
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

      if (redisHandle?.isRunning()) {
        startNovuIfReady();
      }

      const status = await buildStatusPayload(false);
      sendJson(res, 200, { ok: true, saved: true, ...status });
      return;
    }

    if (method === 'POST' && pathname === '/api/setup/restart-novu') {
      if (!lastMongoStatus?.ok || !redisHandle?.isRunning()) {
        sendJson(res, 400, { ok: false, error: 'MongoDB 或内置 Redis 尚未就绪，无法启动 Novu 服务' });
        return;
      }
      startNovuIfReady();
      const status = await buildStatusPayload(false);
      sendJson(res, 200, { ok: true, restarting: true, ...status });
      return;
    }

    // 1b. Dopame OS Agent Action Bridge (/api/actions/:name)
    if ((method === 'POST' || method === 'GET') && pathname.startsWith('/api/actions/')) {
      const actionName = decodeURIComponent(pathname.slice('/api/actions/'.length)).replace(/\/+$/, '');
      const body = method === 'POST' ? await readJsonBody(req) : {};
      const result = await handleActionBridge(actionName, req, body, {
        getApiPort: () => orchestrator.getApiPort(),
        isCoreReady: () => orchestrator.isCoreReady(),
        buildStatusPayload: (refreshMongo) => buildStatusPayload(refreshMongo),
      });
      sendJson(res, result.statusCode, result.payload);
      return;
    }

    // 2. Always-reachable Setup & 5-Service Health UI at /_setup
    if (method === 'GET' && (pathname === '/_setup' || pathname === '/_setup/')) {
      serveSetupPage(req, res);
      return;
    }
    if (method === 'GET' && (pathname === '/_setup/styles.css' || pathname === '/src/styles.css')) {
      const p = resolveSetupAssetPath('src/styles.css');
      if (p) {
        serveFile(p, res);
        return;
      }
    }
    if (method === 'GET' && (pathname === '/_setup/main.js' || pathname === '/src/main.js')) {
      const p = resolveSetupAssetPath('src/main.js');
      if (p) {
        serveFile(p, res);
        return;
      }
    }

    // 2b. Always-reachable Inbox Playground at /_playground
    if (method === 'GET' && (pathname === '/_playground' || pathname.startsWith('/_playground/'))) {
      if (servePlayground(req, pathname, res)) {
        return;
      }
      sendJson(res, 404, {
        ok: false,
        error: 'Inbox Playground bundle not found (run node scripts/build-playground.mjs)',
      });
      return;
    }

    // 3. Same-origin reverse proxy -> @novu/api-service (/v1/*, /v2/*, /openapi*)
    if (isApiProxyPath(pathname)) {
      const apiPort = orchestrator.getApiPort();
      if (!apiPort) {
        sendJson(res, 503, {
          ok: false,
          error: 'Novu API service is starting or waiting for MongoDB',
        });
        return;
      }
      proxyHttp(req, res, apiPort);
      return;
    }

    // 4. Same-origin reverse proxy -> @novu/ws (/socket.io/* HTTP long-polling)
    if (isWsProxyPath(pathname)) {
      const wsPort = orchestrator.getWsPort();
      if (!wsPort) {
        sendJson(res, 503, {
          ok: false,
          error: 'Novu WebSocket service is starting or waiting for MongoDB',
        });
        return;
      }
      proxyHttp(req, res, wsPort);
      return;
    }

    // 5. Same-origin Community Dashboard when all core services are ready; otherwise Setup / Boot Progress UI
    if (method === 'GET') {
      if (lastMongoStatus?.ok && orchestrator.isCoreReady()) {
        if (serveDashboard(req, pathname, res)) {
          return;
        }
      } else {
        serveSetupPage(req, res);
        return;
      }
    }

    sendJson(res, 404, { ok: false, error: `Not found: ${method} ${pathname}` });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!res.headersSent) {
      sendJson(res, 500, { ok: false, error: message });
    }
  }
}

const server = http.createServer((req, res) => {
  void handleRequest(req, res);
});

// Transparent WebSocket Upgrade proxy for /socket.io/* -> @novu/ws
server.on('upgrade', (req, clientSocket, head) => {
  const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
  const wsPort = orchestrator.getWsPort();
  if (!isWsProxyPath(parsedUrl.pathname) || !wsPort) {
    clientSocket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
    clientSocket.destroy();
    return;
  }

  const upstream = net.createConnection({ host: '127.0.0.1', port: wsPort }, () => {
    const headerLines: string[] = [`${req.method || 'GET'} ${req.url || '/'} HTTP/${req.httpVersion}`];
    const rawHeaders = req.rawHeaders || [];
    for (let i = 0; i < rawHeaders.length; i += 2) {
      const name = rawHeaders[i]!;
      const value = rawHeaders[i + 1] ?? '';
      if (name.toLowerCase() === 'host') {
        headerLines.push(`Host: 127.0.0.1:${wsPort}`);
      } else {
        headerLines.push(`${name}: ${value}`);
      }
    }
    headerLines.push('', '');
    upstream.write(headerLines.join('\r\n'));
    if (head && head.length > 0) {
      upstream.write(head);
    }
    upstream.pipe(clientSocket);
    clientSocket.pipe(upstream);
  });

  upstream.on('error', () => {
    try {
      clientSocket.write('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
    } catch {
      // ignore
    }
    clientSocket.destroy();
  });

  clientSocket.on('error', () => {
    upstream.destroy();
  });
});

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[novu-backend] received ${signal}, shutting down ordered services (ws -> worker -> api -> redis)...`);

  const forceTimer = setTimeout(() => {
    process.exit(0);
  }, 2400);
  forceTimer.unref();

  try {
    server.close();
    await orchestrator.stopAll(600);
    if (redisHandle) {
      await redisHandle.stop();
    }
  } finally {
    clearTimeout(forceTimer);
    process.exit(0);
  }
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

async function main(): Promise<void> {
  await initInfrastructure();

  const listenPort = process.env.PORT
    ? Number.parseInt(process.env.PORT, 10)
    : process.env.ACDE_APP_SOCKETS
      ? 3000
      : 0;

  server.listen(listenPort, '127.0.0.1', () => {
    const addr = server.address();
    const port = addr && typeof addr !== 'string' ? addr.port : listenPort;
    gatewayOrigin =
      process.env.FRONT_BASE_URL ||
      (process.env.ACDE_APP_SOCKETS ? 'http://acde.local' : `http://127.0.0.1:${port}`);
    console.log(`NOVU_GATEWAY_READY:http://127.0.0.1:${port}`);
    startNovuIfReady();
  });
}

void main();
