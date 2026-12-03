const LANG_STORAGE_KEY = 'dopame_novu_lang';

const I18N = {
  zh: {
    pageTitle: 'Novu — Dopame OS 五服务健康监控与基础设施引导',
    langToggleAria: '切换界面语言至 English（当前：中文）',
    'topbar.subtitle': 'Dopame OS 同源网关 · 五服务实时健康状态与外置 MongoDB 配置',
    'topbar.openDashboard': '进入 Novu Dashboard',
    'topbar.openDashboardAria': '进入同源托管的 Novu 社区版主控制台',
    'topbar.openPlayground': '打开站内信测试台',
    'topbar.openPlaygroundAria': '打开 Novu 站内信测试台',
    'topbar.refresh': '刷新状态',
    'topbar.refreshAria': '重新检测全部五项服务状态',
    'hero.metaAria': '关键连接详情',
    'services.title': '五项核心服务实时健康状态',
    'services.subtitle': '所有子服务均动态分配 127.0.0.1 独立空闲端口，由总控网关统一同源反代（/v1、/v2、/socket.io）',
    'services.autoRefreshAria': '切换五服务健康状态自动刷新开关（每5秒）',
    'services.autoRefreshOn': '自动刷新 (5s)：开启',
    'services.autoRefreshOff': '自动刷新 (5s)：暂停',
    'services.restartNovu': '重启三后端',
    'services.restartNovuAria': '重新拉起 Novu API、Worker 与 WebSocket 三服务',
    'services.listAria': '五项服务状态列表',
    'services.mongoTitle': '1. 外置 MongoDB',
    'services.redisTitle': '2. 内置 Redis',
    'logs.title': '三后端最近运行日志摘要',
    'logs.tabsAria': '选择要查看运行日志的 Novu 子服务',
    'mongo.title': '外置 MongoDB 连接配置',
    'mongo.subtitle': '保存通过校验的 MONGO_URL 后自动落盘并热拉起 Novu 三后端',
    'mongo.kvAria': 'MongoDB 连接属性',
    'mongo.uriLabel': '当前连接地址',
    'mongo.sourceLabel': '配置来源',
    'mongo.versionLabel': '服务版本 / 延迟',
    'mongo.configPathLabel': '配置文件路径',
    'mongo.errorPrefix': '连接错误详情：',
    'mongo.formAria': '配置外置 MongoDB 连接',
    'mongo.inputLabel': 'MongoDB 连接地址（MONGO_URL）',
    'mongo.inputHelp':
      '支持标准 <code>mongodb://host:port/novu-db</code> 或本地 Unix Socket 路径 <code>/tmp/mongodb-27017.sock</code>。',
    'mongo.presetRowAria': '常用 MongoDB 地址快捷填充',
    'mongo.presetLabel': '快捷填充：',
    'mongo.presetTcp': '默认 TCP (127.0.0.1:27017)',
    'mongo.presetTcpAria': '填充默认 TCP 地址 mongodb://127.0.0.1:27017/novu-db',
    'mongo.presetSock': 'Unix Socket (/tmp/mongodb-27017.sock)',
    'mongo.presetSockAria': '填充 Unix Socket 地址 /tmp/mongodb-27017.sock',
    'mongo.testBtn': '测试连接',
    'mongo.testingBtn': '正在测试...',
    'mongo.testBtnAria': '测试输入的 MongoDB 连接地址',
    'mongo.saveBtn': '保存并连接',
    'mongo.savingBtn': '正在校验并启动...',
    'mongo.saveBtnAria': '保存 MongoDB 地址并连接启动 Novu 服务',
    'runtime.title': '网关运行环境与持久化状态',
    'runtime.subtitle': '纯 Bun 1.4 社区版运行栈 · 零 V8 原生依赖 · 自动密钥持久化',
    'runtime.kvAria': '运行时与数据目录属性',
    'runtime.backendLabel': '运行后端 / 同源入口',
    'runtime.redisPortLabel': '内置 Redis 端口',
    'runtime.redisDirLabel': 'Redis 数据目录',
    'runtime.secretsLabel': '持久化密钥文件',
    'runtime.readinessTitle': '同源网关路由与安全检查',
    'runtime.chkAuth': '纯 JS 鉴权（<code>bcryptjs</code> 替代原生 V8 <code>bcrypt</code>，0 V8 <code>.node</code>）',
    'runtime.chkSecrets': '自动生成并持久化 <code>JWT_SECRET</code> / 32 位 <code>STORE_ENCRYPTION_KEY</code>',
    'guide.title': '外置 MongoDB 8.0 快速安装与启动指引',
    'guide.subtitle': '在宿主机启动 MongoDB 后，在上方填入地址点击「测试连接」或「保存并连接」即可自动拉起 Novu',
    'guide.ubuntuTitle': 'Ubuntu 24.04 / Debian（Dopame OS 推荐）',
    'guide.ubuntuCode':
      'sudo apt-get update && sudo apt-get install -y mongodb-org\nsudo systemctl enable --now mongod\n# 默认监听 127.0.0.1:27017 与 /tmp/mongodb-27017.sock',
    'guide.dockerTitle': 'Docker 一键启动（开发与测试）',
    'guide.uriTitle': '连接地址说明',
    'guide.uriCode':
      '# 默认 TCP 地址：\nmongodb://127.0.0.1:27017/novu-db\n# 若启用账号密码：\nmongodb://user:pass@127.0.0.1:27017/novu-db?authSource=admin',
    sources: {
      env: '环境变量 (MONGO_URL)',
      config: '已持久化配置 ($ACDE_APP_DATA/config.json)',
      'auto-socket': '自动探测 (AF_UNIX Socket)',
      'auto-tcp': '自动探测 (默认 TCP 127.0.0.1:27017)',
      custom: '手动输入',
    },
    status: {
      checking: '正在检测服务状态...',
      allReady: '五服务全部就绪',
      booting: 'Novu 核心服务启动中...',
      mongoDisconnected: 'MongoDB 未连接',
      partialUnready: '部分服务未就绪',
      backendUnreachable: '无法访问本地后端',
      running: '运行中',
      starting: '启动中',
      error: '异常',
      pending: '待启动',
      connected: '已连接',
      disconnected: '未连接',
      fullReady: '全栈就绪',
      redisReady: 'Redis 已就绪',
    },
    lastChecked: (t) => `最近探测：${t}`,
    logOkEmpty: (svc, port, pid) => `[${svc}] 运行正常（127.0.0.1:${port} · PID ${pid}），暂无新增日志输出。`,
    logEmpty: (svc, state) => `[${svc}] 暂无运行日志（当前状态：${state}）。`,
    tile: {
      apiLabel: '/v1/health-check ',
      workerLabel: 'BullMQ 队列 ',
      wsLabel: 'Socket.IO 握手 ',
      readyDetail: (label, probeMs) => `${label}已就绪${probeMs != null ? ` · 探测 ${probeMs}ms` : ''}`,
      readyMeta: (port, pid, readyMs) =>
        `127.0.0.1:${port} · PID ${pid}${readyMs != null ? ` · 启动 ${readyMs}ms` : ''}`,
      startingDetail: (label) => `${label}正在初始化...`,
      startingMetaAlloc: '分配动态端口中',
      errorFallback: '启动失败',
      stoppedMeta: '已停止',
      waitingMongo: '等待 MongoDB 就绪',
      mongoFailed: '连接失败',
      redisDetail: (ms) => `PING ${ms}ms · 随包内置`,
      redisStopped: '未运行',
    },
    hero: {
      readyTitle: '全部五项核心服务运行正常 · Novu 社区版已就绪',
      readyTag: '5/5 READY',
      readyDesc:
        '外置 MongoDB、随包内置 Redis 以及 Bun 1.4 托管的 Novu API / Worker / WebSocket 均已连通，同源反代与社区版 Dashboard 已就绪。',
      bootTitle: 'MongoDB 已连接 — 正在按序拉起 Novu 核心服务...',
      bootTag: '启动中',
      bootDesc:
        '正在按序启动 API（等待 /v1/health-check 返回 200）→ Worker 与 WebSocket，全部就绪后将自动进入 Novu 社区版 Dashboard。',
      noMongoTitle: 'MongoDB 未连接 — 请启动外置 MongoDB 或配置连接地址',
      noMongoTag: '等待 MongoDB',
      noMongoDesc:
        '应用已安全进入引导模式（进程不会崩溃）。随包内置 Redis 已独立运行；请启动外置 MongoDB 8.0 或在下方输入 MONGO_URL 点击「保存并连接」，保存后将自动拉起 Novu 全部服务。',
      chipTryUri: (uri) => `尝试地址: ${uri}`,
      chipErrorCode: (code) => `错误码: ${code}`,
      chipRedisReady: (port) => `内置 Redis 已就绪: 127.0.0.1:${port}`,
      partialTitle: '部分 Novu 服务未就绪 — 请查看下方服务状态并重试',
      partialTag: '需排查',
      partialDesc: 'MongoDB 与内置 Redis 已连通，但部分核心子服务未处于运行态，可点击「重启三后端」重新拉起。',
    },
    mongoVersionOk: (ver, ms) => `MongoDB v${ver} · 延迟 ${ms} ms`,
    mongoVersionFail: (ms) => `连接失败（耗时 ${ms} ms）`,
    notRunning: '未运行',
    chkProxyReady: (apiPort, wsPort) =>
      `同源反代已就绪：/v1/* → 127.0.0.1:${apiPort}，/socket.io/* → 127.0.0.1:${wsPort}`,
    chkProxyWait: '等待 Novu API 与 WebSocket 就绪后激活同源反代',
    chkNovuReady: '全部五项服务（MongoDB + Redis + API + Worker + WS）均健康运行，可进入 Dashboard',
    chkNovuStarting: '正在按序拉起 Novu 三后端，请稍候...',
    chkNovuWait: '等待外置 MongoDB 连接后自动启动 Novu 三后端',
    feedback: {
      fetchErr: (msg) => `无法获取状态：${msg}`,
      emptyUri: '请先输入 MongoDB 连接地址。',
      testOk: (ver, ms) => `测试连接成功！MongoDB v${ver}（延迟 ${ms} ms），可点击「保存并连接」。`,
      testFail: (err, ms) => `测试连接失败：${err}（${ms} ms）`,
      reqFail: (msg) => `请求失败：${msg}`,
      saveOk: (filePath) => `连接成功并已保存至 ${filePath}，正在拉起 Novu 核心服务...`,
      saveFail: (err) => `保存失败（连接未通过校验）：${err}`,
      restartOk: '已触发 Novu 三后端重启，正在等待就绪...',
      restartFail: (err) => err || '重启失败',
      restartReqFail: (msg) => `重启请求失败：${msg}`,
    },
  },
  en: {
    pageTitle: 'Novu — Dopame OS 5-Service Health Monitor & Infrastructure Setup',
    langToggleAria: 'Switch interface language to Chinese (Current: English)',
    'topbar.subtitle': 'Dopame OS Same-Origin Gateway · Live 5-Service Health & External MongoDB Setup',
    'topbar.openDashboard': 'Open Novu Dashboard',
    'topbar.openDashboardAria': 'Open same-origin Novu Community Edition Dashboard',
    'topbar.openPlayground': 'Open Inbox Playground',
    'topbar.openPlaygroundAria': 'Open Novu Inbox Playground',
    'topbar.refresh': 'Refresh Status',
    'topbar.refreshAria': 'Re-probe all five core services immediately',
    'hero.metaAria': 'Key connection details',
    'services.title': 'Five Core Services Live Health',
    'services.subtitle':
      'All child services bind dynamic loopback ports on 127.0.0.1 behind the same-origin gateway (/v1, /v2, /socket.io)',
    'services.autoRefreshAria': 'Toggle 5-second automatic health refresh',
    'services.autoRefreshOn': 'Auto-Refresh (5s): ON',
    'services.autoRefreshOff': 'Auto-Refresh (5s): PAUSED',
    'services.restartNovu': 'Restart 3 Backends',
    'services.restartNovuAria': 'Restart Novu API, Worker, and WebSocket services',
    'services.listAria': 'Five core services status list',
    'services.mongoTitle': '1. External MongoDB',
    'services.redisTitle': '2. Bundled Redis',
    'logs.title': 'Recent Backend Logs Summary',
    'logs.tabsAria': 'Select Novu backend service log stream',
    'mongo.title': 'External MongoDB Configuration',
    'mongo.subtitle': 'Validated MONGO_URL is persisted to disk and hot-starts the 3 Novu backends',
    'mongo.kvAria': 'MongoDB connection attributes',
    'mongo.uriLabel': 'Active URI',
    'mongo.sourceLabel': 'Config Source',
    'mongo.versionLabel': 'Version / Latency',
    'mongo.configPathLabel': 'Config File Path',
    'mongo.errorPrefix': 'Connection Error: ',
    'mongo.formAria': 'Configure external MongoDB connection',
    'mongo.inputLabel': 'MongoDB Connection URI (MONGO_URL)',
    'mongo.inputHelp':
      'Supports standard <code>mongodb://host:port/novu-db</code> or local Unix Socket path <code>/tmp/mongodb-27017.sock</code>.',
    'mongo.presetRowAria': 'Quick-fill common MongoDB URIs',
    'mongo.presetLabel': 'Quick Fill:',
    'mongo.presetTcp': 'Default TCP (127.0.0.1:27017)',
    'mongo.presetTcpAria': 'Fill default TCP URI mongodb://127.0.0.1:27017/novu-db',
    'mongo.presetSock': 'Unix Socket (/tmp/mongodb-27017.sock)',
    'mongo.presetSockAria': 'Fill Unix Socket path /tmp/mongodb-27017.sock',
    'mongo.testBtn': 'Test Connection',
    'mongo.testingBtn': 'Testing...',
    'mongo.testBtnAria': 'Test the entered MongoDB connection URI',
    'mongo.saveBtn': 'Save & Connect',
    'mongo.savingBtn': 'Validating & Starting...',
    'mongo.saveBtnAria': 'Save MongoDB URI and start Novu services',
    'runtime.title': 'Gateway Runtime & Persistence',
    'runtime.subtitle': 'Pure Bun 1.4 Community Stack · Zero V8 Native Addons · Auto Secret Persistence',
    'runtime.kvAria': 'Runtime and data directory properties',
    'runtime.backendLabel': 'Runtime / Origin',
    'runtime.redisPortLabel': 'Bundled Redis Port',
    'runtime.redisDirLabel': 'Redis Data Dir',
    'runtime.secretsLabel': 'Persisted Secrets',
    'runtime.readinessTitle': 'Same-Origin Routing & Security Checks',
    'runtime.chkAuth': 'Pure JS auth (<code>bcryptjs</code> replaces V8 <code>bcrypt</code>, 0 V8 <code>.node</code>)',
    'runtime.chkSecrets': 'Auto-generated & persisted <code>JWT_SECRET</code> / 32-char <code>STORE_ENCRYPTION_KEY</code>',
    'guide.title': 'External MongoDB 8.0 Quick Install & Start Guide',
    'guide.subtitle':
      'Start MongoDB on the host, then enter MONGO_URL above and click "Test Connection" or "Save & Connect" to launch Novu',
    'guide.ubuntuTitle': 'Ubuntu 24.04 / Debian (Recommended for Dopame OS)',
    'guide.ubuntuCode':
      'sudo apt-get update && sudo apt-get install -y mongodb-org\nsudo systemctl enable --now mongod\n# Listens on 127.0.0.1:27017 and /tmp/mongodb-27017.sock by default',
    'guide.dockerTitle': 'Docker One-Command Start (Dev & Testing)',
    'guide.uriTitle': 'Connection URI Reference',
    'guide.uriCode':
      '# Default TCP URI:\nmongodb://127.0.0.1:27017/novu-db\n# With authentication enabled:\nmongodb://user:pass@127.0.0.1:27017/novu-db?authSource=admin',
    sources: {
      env: 'Environment Variable (MONGO_URL)',
      config: 'Persisted Config ($ACDE_APP_DATA/config.json)',
      'auto-socket': 'Auto-Detected (AF_UNIX Socket)',
      'auto-tcp': 'Auto-Detected (Default TCP 127.0.0.1:27017)',
      custom: 'Manual Input',
    },
    status: {
      checking: 'Checking service health...',
      allReady: 'All 5 Services Ready',
      booting: 'Starting Novu Core Services...',
      mongoDisconnected: 'MongoDB Disconnected',
      partialUnready: 'Partially Ready',
      backendUnreachable: 'Local Backend Unreachable',
      running: 'Running',
      starting: 'Starting',
      error: 'Error',
      pending: 'Pending',
      connected: 'Connected',
      disconnected: 'Disconnected',
      fullReady: 'Full Stack Ready',
      redisReady: 'Redis Ready',
    },
    lastChecked: (t) => `Last checked: ${t}`,
    logOkEmpty: (svc, port, pid) => `[${svc}] Healthy (127.0.0.1:${port} · PID ${pid}), no recent log lines.`,
    logEmpty: (svc, state) => `[${svc}] No runtime logs yet (state: ${state}).`,
    tile: {
      apiLabel: '/v1/health-check ',
      workerLabel: 'BullMQ Queue ',
      wsLabel: 'Socket.IO Handshake ',
      readyDetail: (label, probeMs) => `${label}ready${probeMs != null ? ` · probe ${probeMs}ms` : ''}`,
      readyMeta: (port, pid, readyMs) =>
        `127.0.0.1:${port} · PID ${pid}${readyMs != null ? ` · boot ${readyMs}ms` : ''}`,
      startingDetail: (label) => `${label}initializing...`,
      startingMetaAlloc: 'Allocating loopback port...',
      errorFallback: 'Startup failed',
      stoppedMeta: 'Stopped',
      waitingMongo: 'Waiting for MongoDB',
      mongoFailed: 'Connection failed',
      redisDetail: (ms) => `PING ${ms}ms · Bundled`,
      redisStopped: 'Not running',
    },
    hero: {
      readyTitle: 'All Five Core Services Healthy · Novu Community Edition Ready',
      readyTag: '5/5 READY',
      readyDesc:
        'External MongoDB, bundled Redis, and Bun 1.4 managed Novu API / Worker / WebSocket are connected. Same-origin reverse proxy and Community Dashboard are ready.',
      bootTitle: 'MongoDB Connected — Starting Novu Core Services in Order...',
      bootTag: 'STARTING',
      bootDesc:
        'Launching API (waiting for /v1/health-check 200) → Worker & WebSocket. Once all services are ready, you can enter the Novu Community Dashboard.',
      noMongoTitle: 'MongoDB Disconnected — Start External MongoDB or Configure URI',
      noMongoTag: 'WAITING FOR MONGODB',
      noMongoDesc:
        'Safe setup mode active (the process will never crash). Bundled Redis is running independently; start external MongoDB 8.0 or enter MONGO_URL below and click "Save & Connect" to hot-start Novu.',
      chipTryUri: (uri) => `Target URI: ${uri}`,
      chipErrorCode: (code) => `Error Code: ${code}`,
      chipRedisReady: (port) => `Bundled Redis Ready: 127.0.0.1:${port}`,
      partialTitle: 'Some Novu Services Are Not Ready — Review Status Below and Retry',
      partialTag: 'ATTENTION',
      partialDesc:
        'MongoDB and bundled Redis are healthy, but one or more Novu backend services are not running. Click "Restart 3 Backends" to recover.',
    },
    mongoVersionOk: (ver, ms) => `MongoDB v${ver} · latency ${ms} ms`,
    mongoVersionFail: (ms) => `Connection failed (${ms} ms)`,
    notRunning: 'Not running',
    chkProxyReady: (apiPort, wsPort) =>
      `Same-origin proxy active: /v1/* → 127.0.0.1:${apiPort}, /socket.io/* → 127.0.0.1:${wsPort}`,
    chkProxyWait: 'Waiting for Novu API & WebSocket to activate same-origin proxy',
    chkNovuReady: 'All 5 services (MongoDB + Redis + API + Worker + WS) are healthy and ready for Dashboard',
    chkNovuStarting: 'Starting Novu API / Worker / WebSocket in order...',
    chkNovuWait: 'Waiting for external MongoDB before starting Novu backends',
    feedback: {
      fetchErr: (msg) => `Failed to fetch status: ${msg}`,
      emptyUri: 'Please enter a MongoDB connection URI first.',
      testOk: (ver, ms) => `Connection succeeded! MongoDB v${ver} (${ms} ms). Click "Save & Connect" to persist.`,
      testFail: (err, ms) => `Connection test failed: ${err} (${ms} ms)`,
      reqFail: (msg) => `Request failed: ${msg}`,
      saveOk: (filePath) => `Connected and saved to ${filePath}. Starting Novu core services...`,
      saveFail: (err) => `Save failed (validation failed): ${err}`,
      restartOk: 'Triggered Novu 3-backend restart. Waiting for services to become ready...',
      restartFail: (err) => err || 'Restart failed',
      restartReqFail: (msg) => `Restart request failed: ${msg}`,
    },
  },
};

function resolveInitialLang() {
  try {
    const params = new URLSearchParams(window.location.search);
    const q = params.get('lang');
    if (q === 'en' || q === 'zh') {
      window.localStorage.setItem(LANG_STORAGE_KEY, q);
      return q;
    }
    const saved = window.localStorage.getItem(LANG_STORAGE_KEY);
    if (saved === 'en' || saved === 'zh') return saved;
  } catch {}
  return 'zh';
}

let currentLang = resolveInitialLang();
let latestStatusData = null;

function dict() {
  return I18N[currentLang] || I18N.zh;
}

const isExplicitSetupRoute = window.location.pathname.startsWith('/_setup');

const els = {
  overallBadge: document.getElementById('overall-badge'),
  btnOpenDashboard: document.getElementById('btn-open-dashboard'),
  btnOpenPlayground: document.getElementById('btn-open-playground'),
  btnRefresh: document.getElementById('btn-refresh'),
  btnLangToggle: document.getElementById('btn-lang-toggle'),
  btnAutoRefresh: document.getElementById('btn-auto-refresh'),
  lastCheckedDisplay: document.getElementById('last-checked-display'),
  serviceLogOutput: document.getElementById('service-log-output'),
  btnRestartNovu: document.getElementById('btn-restart-novu'),
  heroBanner: document.getElementById('hero-banner'),
  heroTitle: document.getElementById('hero-title'),
  heroTag: document.getElementById('hero-tag'),
  heroDesc: document.getElementById('hero-desc'),
  heroMeta: document.getElementById('hero-meta'),
  // 5-service tiles
  svcMongo: document.getElementById('svc-mongo'),
  svcMongoBadge: document.getElementById('svc-mongo-badge'),
  svcMongoDetail: document.getElementById('svc-mongo-detail'),
  svcMongoMeta: document.getElementById('svc-mongo-meta'),
  svcRedis: document.getElementById('svc-redis'),
  svcRedisBadge: document.getElementById('svc-redis-badge'),
  svcRedisDetail: document.getElementById('svc-redis-detail'),
  svcRedisMeta: document.getElementById('svc-redis-meta'),
  svcApi: document.getElementById('svc-api'),
  svcApiBadge: document.getElementById('svc-api-badge'),
  svcApiDetail: document.getElementById('svc-api-detail'),
  svcApiMeta: document.getElementById('svc-api-meta'),
  svcWorker: document.getElementById('svc-worker'),
  svcWorkerBadge: document.getElementById('svc-worker-badge'),
  svcWorkerDetail: document.getElementById('svc-worker-detail'),
  svcWorkerMeta: document.getElementById('svc-worker-meta'),
  svcWs: document.getElementById('svc-ws'),
  svcWsBadge: document.getElementById('svc-ws-badge'),
  svcWsDetail: document.getElementById('svc-ws-detail'),
  svcWsMeta: document.getElementById('svc-ws-meta'),
  // Mongo & Runtime cards
  mongoBadge: document.getElementById('mongo-badge'),
  mongoUriDisplay: document.getElementById('mongo-uri-display'),
  mongoSourceDisplay: document.getElementById('mongo-source-display'),
  mongoVersionDisplay: document.getElementById('mongo-version-display'),
  configPathDisplay: document.getElementById('config-path-display'),
  mongoErrorBox: document.getElementById('mongo-error-box'),
  mongoErrorText: document.getElementById('mongo-error-text'),
  mongoForm: document.getElementById('mongo-form'),
  mongoUrlInput: document.getElementById('mongo-url-input'),
  btnTestMongo: document.getElementById('btn-test-mongo'),
  btnSaveMongo: document.getElementById('btn-save-mongo'),
  testFeedback: document.getElementById('test-feedback'),
  redisBadge: document.getElementById('redis-badge'),
  redisAddrDisplay: document.getElementById('redis-addr-display'),
  redisDatadirDisplay: document.getElementById('redis-datadir-display'),
  secretsPathDisplay: document.getElementById('secrets-path-display'),
  runtimeDisplay: document.getElementById('runtime-display'),
  chkProxy: document.getElementById('chk-proxy'),
  chkNovu: document.getElementById('chk-novu'),
  installGuideSection: document.getElementById('install-guide-section'),
  guideUbuntuCode: document.getElementById('guide-ubuntu-code'),
  guideUriCode: document.getElementById('guide-uri-code'),
};

let userEditedInput = false;
let pollTimer = null;
let autoRefreshEnabled = true;
let activeLogService = 'api';
let latestServicesPayload = {};

function updateAutoRefreshButton() {
  if (!els.btnAutoRefresh) return;
  const d = dict();
  els.btnAutoRefresh.setAttribute('aria-checked', String(autoRefreshEnabled));
  els.btnAutoRefresh.classList.toggle('switch-on', autoRefreshEnabled);
  els.btnAutoRefresh.textContent = autoRefreshEnabled
    ? d['services.autoRefreshOn']
    : d['services.autoRefreshOff'];
}

function applyStaticTranslations() {
  const d = dict();
  document.documentElement.lang = currentLang === 'en' ? 'en' : 'zh-CN';
  document.title = d.pageTitle;

  for (const el of document.querySelectorAll('[data-i18n]')) {
    const key = el.getAttribute('data-i18n');
    if (key && typeof d[key] === 'string') {
      el.textContent = d[key];
    }
  }
  for (const el of document.querySelectorAll('[data-i18n-html]')) {
    const key = el.getAttribute('data-i18n-html');
    if (key && typeof d[key] === 'string') {
      el.innerHTML = d[key];
    }
  }
  for (const el of document.querySelectorAll('[data-i18n-aria]')) {
    const key = el.getAttribute('data-i18n-aria');
    if (key && typeof d[key] === 'string') {
      el.setAttribute('aria-label', d[key]);
    }
  }
  if (els.guideUbuntuCode) els.guideUbuntuCode.textContent = d['guide.ubuntuCode'];
  if (els.guideUriCode) els.guideUriCode.textContent = d['guide.uriCode'];

  if (els.btnLangToggle) {
    els.btnLangToggle.setAttribute('aria-label', d.langToggleAria);
    els.btnLangToggle.setAttribute('data-lang', currentLang);
    for (const opt of els.btnLangToggle.querySelectorAll('[data-lang-opt]')) {
      opt.classList.toggle('is-active', opt.getAttribute('data-lang-opt') === currentLang);
    }
  }

  updateAutoRefreshButton();
}

function setLanguage(lang) {
  currentLang = lang === 'en' ? 'en' : 'zh';
  try {
    window.localStorage.setItem(LANG_STORAGE_KEY, currentLang);
  } catch {}
  applyStaticTranslations();
  if (latestStatusData) {
    renderStatus(latestStatusData);
  } else {
    renderActiveLogs();
  }
}

function renderActiveLogs() {
  if (!els.serviceLogOutput) return;
  const d = dict();
  const svc = latestServicesPayload[activeLogService];
  const lines = Array.isArray(svc?.recentLogs) ? svc.recentLogs : [];
  if (lines.length === 0) {
    els.serviceLogOutput.textContent = svc?.ok
      ? d.logOkEmpty(activeLogService, svc.port, svc.pid ?? '—')
      : d.logEmpty(activeLogService, svc?.state || 'stopped');
    return;
  }
  els.serviceLogOutput.textContent = lines.join('\n');
}

function setPill(el, kind, text) {
  el.className = `status-pill status-${kind}`;
  el.textContent = text;
}

function setCheckItem(el, state, text) {
  el.className = `check-item check-${state}`;
  const dot = el.querySelector('.check-dot');
  const label = el.querySelector('span:last-child');
  if (dot) dot.textContent = state === 'ok' ? '✓' : state === 'warn' ? '!' : '…';
  if (label) label.textContent = text;
}

function showFeedback(kind, message) {
  els.testFeedback.className = `feedback feedback-${kind}`;
  els.testFeedback.textContent = message;
  els.testFeedback.classList.remove('hidden');
}

function renderServiceTile(tile, badgeEl, detailEl, metaEl, svc, labelText) {
  if (!svc) return;
  const d = dict();
  if (svc.ok) {
    tile.className = 'svc-tile svc-ok';
    setPill(badgeEl, 'ok', d.status.running);
    detailEl.textContent = d.tile.readyDetail(labelText, svc.probeLatencyMs);
    metaEl.textContent = d.tile.readyMeta(svc.port, svc.pid ?? '—', svc.readyMs);
  } else if (svc.state === 'starting') {
    tile.className = 'svc-tile svc-starting';
    setPill(badgeEl, 'loading', d.status.starting);
    detailEl.textContent = d.tile.startingDetail(labelText);
    metaEl.textContent = svc.port ? `127.0.0.1:${svc.port} · PID ${svc.pid ?? '—'}` : d.tile.startingMetaAlloc;
  } else if (svc.state === 'error') {
    tile.className = 'svc-tile svc-warn';
    setPill(badgeEl, 'warn', d.status.error);
    detailEl.textContent = svc.error || d.tile.errorFallback;
    metaEl.textContent = svc.port ? `127.0.0.1:${svc.port}` : d.tile.stoppedMeta;
  } else {
    tile.className = 'svc-tile svc-pending';
    setPill(badgeEl, 'loading', d.status.pending);
    detailEl.textContent = labelText.trim();
    metaEl.textContent = d.tile.waitingMongo;
  }
}

function renderStatus(data) {
  latestStatusData = data;
  const d = dict();
  const mongo = data.mongo || {};
  const redis = data.redis || {};
  const services = data.services || {};
  const mongoOk = Boolean(mongo.ok);
  const redisOk = Boolean(redis.ok);
  const allReady = Boolean(data.novuReady);
  const isStarting = Boolean(data.novuStarting);

  // Outside acde.local, auto-enter Novu Dashboard once all 5 services become ready.
  // Inside Dopame OS (acde.local), keep the page alive without forcing a full top-level reload
  // that would cycle the backend process; show prominent Ready buttons & keep acde:actions registered.
  const isAcdeHost = window.location.hostname === 'acde.local';
  if (!isExplicitSetupRoute && !isAcdeHost && allReady) {
    window.location.replace('/');
    return;
  }

  // Schedule auto-poll while Novu services are booting or when 5s live monitor is enabled on /_setup
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  if (mongoOk && !allReady && isStarting) {
    pollTimer = setTimeout(() => void fetchStatus(false), 1200);
  } else if (isExplicitSetupRoute && autoRefreshEnabled) {
    pollTimer = setTimeout(() => void fetchStatus(false), 5000);
  }

  latestServicesPayload = services;
  renderActiveLogs();
  if (els.lastCheckedDisplay && data.checkedAt) {
    els.lastCheckedDisplay.textContent = d.lastChecked(new Date(data.checkedAt).toLocaleTimeString());
  }

  // Top overall badge & buttons
  els.btnOpenDashboard.classList.toggle('hidden', !allReady);
  if (els.btnOpenPlayground) {
    els.btnOpenPlayground.classList.toggle('hidden', !allReady);
  }
  els.btnRestartNovu.classList.toggle('hidden', !(mongoOk && redisOk));

  if (allReady) {
    setPill(els.overallBadge, 'ok', d.status.allReady);
  } else if (mongoOk && isStarting) {
    setPill(els.overallBadge, 'loading', d.status.booting);
  } else if (!mongoOk) {
    setPill(els.overallBadge, 'warn', d.status.mongoDisconnected);
  } else {
    setPill(els.overallBadge, 'warn', d.status.partialUnready);
  }

  // Hero banner
  els.heroMeta.innerHTML = '';
  const addChip = (text) => {
    const span = document.createElement('span');
    span.className = 'meta-chip';
    span.textContent = text;
    els.heroMeta.appendChild(span);
  };

  if (allReady) {
    els.heroBanner.className = 'banner banner-ok';
    els.heroTitle.textContent = d.hero.readyTitle;
    els.heroTag.textContent = d.hero.readyTag;
    els.heroDesc.textContent = d.hero.readyDesc;
    addChip(`MongoDB v${mongo.version || 'connected'} (${mongo.latencyMs ?? 0}ms)`);
    addChip(`Redis 127.0.0.1:${redis.port}`);
    addChip(`API 127.0.0.1:${services.api?.port}`);
    addChip(`Worker 127.0.0.1:${services.worker?.port}`);
    addChip(`WS 127.0.0.1:${services.ws?.port}`);
  } else if (mongoOk && isStarting) {
    els.heroBanner.className = 'banner banner-loading';
    els.heroTitle.textContent = d.hero.bootTitle;
    els.heroTag.textContent = d.hero.bootTag;
    els.heroDesc.textContent = d.hero.bootDesc;
    addChip(`MongoDB v${mongo.version || ''}`);
    if (redisOk) addChip(`Redis 127.0.0.1:${redis.port}`);
  } else if (!mongoOk) {
    els.heroBanner.className = 'banner banner-warn';
    els.heroTitle.textContent = d.hero.noMongoTitle;
    els.heroTag.textContent = d.hero.noMongoTag;
    els.heroDesc.textContent = d.hero.noMongoDesc;
    addChip(d.hero.chipTryUri(mongo.displayUri || 'mongodb://127.0.0.1:27017/novu-db'));
    addChip(d.hero.chipErrorCode(mongo.errorCode || 'CONNECTION_FAILED'));
    if (redisOk) addChip(d.hero.chipRedisReady(redis.port));
  } else {
    els.heroBanner.className = 'banner banner-warn';
    els.heroTitle.textContent = d.hero.partialTitle;
    els.heroTag.textContent = d.hero.partialTag;
    els.heroDesc.textContent = d.hero.partialDesc;
  }

  // 5-service tiles
  if (mongoOk) {
    els.svcMongo.className = 'svc-tile svc-ok';
    setPill(els.svcMongoBadge, 'ok', d.status.connected);
    els.svcMongoDetail.textContent = `MongoDB v${mongo.version || 'connected'} · ${mongo.latencyMs ?? 0}ms`;
    els.svcMongoMeta.textContent = mongo.displayUri || '—';
  } else {
    els.svcMongo.className = 'svc-tile svc-warn';
    setPill(els.svcMongoBadge, 'warn', d.status.disconnected);
    els.svcMongoDetail.textContent = mongo.errorCode || d.tile.mongoFailed;
    els.svcMongoMeta.textContent = mongo.displayUri || '—';
  }

  if (redisOk) {
    els.svcRedis.className = 'svc-tile svc-ok';
    setPill(els.svcRedisBadge, 'ok', d.status.running);
    els.svcRedisDetail.textContent = d.tile.redisDetail(redis.latencyMs ?? 0);
    els.svcRedisMeta.textContent = `${redis.host}:${redis.port} · PID ${redis.pid ?? '—'}`;
  } else {
    els.svcRedis.className = 'svc-tile svc-warn';
    setPill(els.svcRedisBadge, 'warn', d.status.error);
    els.svcRedisDetail.textContent = redis.error || d.tile.redisStopped;
    els.svcRedisMeta.textContent = '—';
  }

  renderServiceTile(els.svcApi, els.svcApiBadge, els.svcApiDetail, els.svcApiMeta, services.api, d.tile.apiLabel);
  renderServiceTile(
    els.svcWorker,
    els.svcWorkerBadge,
    els.svcWorkerDetail,
    els.svcWorkerMeta,
    services.worker,
    d.tile.workerLabel
  );
  renderServiceTile(els.svcWs, els.svcWsBadge, els.svcWsDetail, els.svcWsMeta, services.ws, d.tile.wsLabel);

  // MongoDB Card
  setPill(els.mongoBadge, mongoOk ? 'ok' : 'warn', mongoOk ? d.status.connected : d.status.disconnected);
  els.mongoUriDisplay.textContent = mongo.displayUri || '—';
  els.mongoSourceDisplay.textContent = d.sources[mongo.source] || mongo.source || '—';
  els.mongoVersionDisplay.textContent = mongoOk
    ? d.mongoVersionOk(mongo.version || 'unknown', mongo.latencyMs ?? 0)
    : d.mongoVersionFail(mongo.latencyMs ?? 0);
  els.configPathDisplay.textContent = data.configFilePath || '—';

  if (!mongoOk && mongo.error) {
    els.mongoErrorText.textContent = `[${mongo.errorCode || 'ERROR'}] ${mongo.error}`;
    els.mongoErrorBox.classList.remove('hidden');
  } else {
    els.mongoErrorBox.classList.add('hidden');
  }

  if (!userEditedInput && mongo.displayUri) {
    els.mongoUrlInput.value = mongo.uri || mongo.displayUri;
  }

  // Runtime & Redis Card
  setPill(
    els.redisBadge,
    allReady ? 'ok' : redisOk ? 'loading' : 'warn',
    allReady ? d.status.fullReady : redisOk ? d.status.redisReady : d.status.error
  );
  els.runtimeDisplay.textContent = `${data.runtime || 'unknown'} · ${data.origin || window.location.origin}`;
  els.redisAddrDisplay.textContent = redisOk ? `${redis.host}:${redis.port} (PID ${redis.pid})` : d.notRunning;
  els.redisDatadirDisplay.textContent = redis.dataDir || '—';
  els.secretsPathDisplay.textContent = data.secretsFilePath || '—';

  setCheckItem(
    els.chkProxy,
    services.api?.ok && services.ws?.ok ? 'ok' : isStarting ? 'pending' : 'warn',
    services.api?.ok && services.ws?.ok
      ? d.chkProxyReady(services.api.port, services.ws.port)
      : d.chkProxyWait
  );
  setCheckItem(
    els.chkNovu,
    allReady ? 'ok' : isStarting ? 'pending' : 'warn',
    allReady ? d.chkNovuReady : isStarting ? d.chkNovuStarting : d.chkNovuWait
  );

  els.installGuideSection.classList.toggle('hidden', mongoOk);
}

async function fetchStatus(refresh = false) {
  els.btnRefresh.disabled = true;
  try {
    const res = await fetch(`/api/setup/status${refresh ? '?refresh=1' : ''}`, { cache: 'no-store' });
    const data = await res.json();
    renderStatus(data);
  } catch (err) {
    const d = dict();
    setPill(els.overallBadge, 'warn', d.status.backendUnreachable);
    showFeedback('err', d.feedback.fetchErr(err instanceof Error ? err.message : String(err)));
  } finally {
    els.btnRefresh.disabled = false;
  }
}

async function testMongo() {
  const d = dict();
  const uri = els.mongoUrlInput.value.trim();
  if (!uri) {
    showFeedback('err', d.feedback.emptyUri);
    return;
  }
  els.btnTestMongo.disabled = true;
  els.btnTestMongo.textContent = d['mongo.testingBtn'];
  try {
    const res = await fetch('/api/setup/test-mongo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uri }),
    });
    const result = await res.json();
    if (result.ok) {
      showFeedback('ok', d.feedback.testOk(result.version || 'unknown', result.latencyMs ?? 0));
    } else {
      showFeedback('err', d.feedback.testFail(result.error || d.tile.mongoFailed, result.latencyMs ?? 0));
    }
  } catch (err) {
    showFeedback('err', d.feedback.reqFail(err instanceof Error ? err.message : String(err)));
  } finally {
    els.btnTestMongo.disabled = false;
    els.btnTestMongo.textContent = dict()['mongo.testBtn'];
  }
}

async function saveMongo(event) {
  event.preventDefault();
  const d = dict();
  const uri = els.mongoUrlInput.value.trim();
  if (!uri) {
    showFeedback('err', d.feedback.emptyUri);
    return;
  }
  els.btnSaveMongo.disabled = true;
  els.btnSaveMongo.textContent = d['mongo.savingBtn'];
  try {
    const res = await fetch('/api/setup/save-mongo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uri }),
    });
    const result = await res.json();
    if (res.ok && result.ok) {
      userEditedInput = false;
      renderStatus(result);
      showFeedback('ok', d.feedback.saveOk(result.configFilePath));
    } else {
      showFeedback('err', d.feedback.saveFail(result.error || d.tile.mongoFailed));
    }
  } catch (err) {
    showFeedback('err', d.feedback.reqFail(err instanceof Error ? err.message : String(err)));
  } finally {
    els.btnSaveMongo.disabled = false;
    els.btnSaveMongo.textContent = dict()['mongo.saveBtn'];
  }
}

async function restartNovu() {
  const d = dict();
  els.btnRestartNovu.disabled = true;
  try {
    const res = await fetch('/api/setup/restart-novu', { method: 'POST' });
    const result = await res.json();
    if (res.ok && result.ok) {
      renderStatus(result);
      showFeedback('ok', d.feedback.restartOk);
    } else {
      showFeedback('err', d.feedback.restartFail(result.error));
    }
  } catch (err) {
    showFeedback('err', d.feedback.restartReqFail(err instanceof Error ? err.message : String(err)));
  } finally {
    els.btnRestartNovu.disabled = false;
  }
}

els.mongoUrlInput.addEventListener('input', () => {
  userEditedInput = true;
});

for (const btn of document.querySelectorAll('[data-preset]')) {
  btn.addEventListener('click', () => {
    const preset = btn.getAttribute('data-preset') || '';
    els.mongoUrlInput.value = preset;
    userEditedInput = true;
    els.mongoUrlInput.focus();
  });
}

els.btnRefresh.addEventListener('click', () => void fetchStatus(true));
els.btnTestMongo.addEventListener('click', () => void testMongo());
els.mongoForm.addEventListener('submit', (e) => void saveMongo(e));
els.btnRestartNovu.addEventListener('click', () => void restartNovu());

if (els.btnLangToggle) {
  els.btnLangToggle.addEventListener('click', () => {
    setLanguage(currentLang === 'en' ? 'zh' : 'en');
  });
}

window.addEventListener('storage', (ev) => {
  if (ev.key === LANG_STORAGE_KEY && (ev.newValue === 'en' || ev.newValue === 'zh')) {
    setLanguage(ev.newValue);
  }
});

if (els.btnAutoRefresh) {
  els.btnAutoRefresh.addEventListener('click', () => {
    autoRefreshEnabled = !autoRefreshEnabled;
    updateAutoRefreshButton();
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (autoRefreshEnabled && isExplicitSetupRoute) {
      pollTimer = setTimeout(() => void fetchStatus(false), 5000);
    }
  });
}

for (const tabBtn of document.querySelectorAll('[data-log-service]')) {
  tabBtn.addEventListener('click', () => {
    const svcKey = tabBtn.getAttribute('data-log-service') || 'api';
    activeLogService = svcKey;
    for (const other of document.querySelectorAll('[data-log-service]')) {
      const selected = other === tabBtn;
      other.setAttribute('aria-selected', String(selected));
      other.classList.toggle('log-tab-active', selected);
    }
    renderActiveLogs();
  });
}

applyStaticTranslations();
void fetchStatus(false);
