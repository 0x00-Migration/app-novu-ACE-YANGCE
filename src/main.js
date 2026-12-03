const SOURCE_LABELS = {
  env: '环境变量 (MONGO_URL)',
  config: '已持久化配置 ($ACDE_APP_DATA/config.json)',
  'auto-socket': '自动探测 (AF_UNIX Socket)',
  'auto-tcp': '自动探测 (默认 TCP 127.0.0.1:27017)',
  custom: '手动输入',
};

const isExplicitSetupRoute = window.location.pathname.startsWith('/_setup');

const els = {
  overallBadge: document.getElementById('overall-badge'),
  btnOpenDashboard: document.getElementById('btn-open-dashboard'),
  btnOpenPlayground: document.getElementById('btn-open-playground'),
  btnRefresh: document.getElementById('btn-refresh'),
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
};

let userEditedInput = false;
let pollTimer = null;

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
  if (svc.ok) {
    tile.className = 'svc-tile svc-ok';
    setPill(badgeEl, 'ok', '运行中');
    detailEl.textContent = `${labelText}已就绪`;
    metaEl.textContent = `127.0.0.1:${svc.port} · PID ${svc.pid ?? '—'}${svc.readyMs != null ? ` · ${svc.readyMs}ms` : ''}`;
  } else if (svc.state === 'starting') {
    tile.className = 'svc-tile svc-starting';
    setPill(badgeEl, 'loading', '启动中');
    detailEl.textContent = `${labelText}正在初始化...`;
    metaEl.textContent = svc.port ? `127.0.0.1:${svc.port} · PID ${svc.pid ?? '—'}` : '分配动态端口中';
  } else if (svc.state === 'error') {
    tile.className = 'svc-tile svc-warn';
    setPill(badgeEl, 'warn', '异常');
    detailEl.textContent = svc.error || '启动失败';
    metaEl.textContent = svc.port ? `127.0.0.1:${svc.port}` : '已停止';
  } else {
    tile.className = 'svc-tile svc-pending';
    setPill(badgeEl, 'loading', '待启动');
    detailEl.textContent = labelText;
    metaEl.textContent = '等待 MongoDB 就绪';
  }
}

function renderStatus(data) {
  const mongo = data.mongo || {};
  const redis = data.redis || {};
  const services = data.services || {};
  const mongoOk = Boolean(mongo.ok);
  const redisOk = Boolean(redis.ok);
  const allReady = Boolean(data.novuReady);
  const isStarting = Boolean(data.novuStarting);

  // If user is at `/` (not `/_setup`) and all 5 services just became ready, enter Novu Dashboard automatically!
  if (!isExplicitSetupRoute && allReady) {
    window.location.replace('/');
    return;
  }

  // Schedule auto-poll while Novu services are booting
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  if (mongoOk && !allReady && isStarting) {
    pollTimer = setTimeout(() => void fetchStatus(false), 1200);
  }

  // Top overall badge & buttons
  els.btnOpenDashboard.classList.toggle('hidden', !allReady);
  if (els.btnOpenPlayground) {
    els.btnOpenPlayground.classList.toggle('hidden', !allReady);
  }
  els.btnRestartNovu.classList.toggle('hidden', !(mongoOk && redisOk));

  if (allReady) {
    setPill(els.overallBadge, 'ok', '五服务全部就绪');
  } else if (mongoOk && isStarting) {
    setPill(els.overallBadge, 'loading', 'Novu 核心服务启动中...');
  } else if (!mongoOk) {
    setPill(els.overallBadge, 'warn', 'MongoDB 未连接');
  } else {
    setPill(els.overallBadge, 'warn', '部分服务未就绪');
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
    els.heroTitle.textContent = '全部五项核心服务运行正常 · Novu 社区版已就绪';
    els.heroTag.textContent = '5/5 READY';
    els.heroDesc.textContent =
      '外置 MongoDB、随包内置 Redis 以及 Bun 1.4 托管的 Novu API / Worker / WebSocket 均已连通，同源反代与社区版 Dashboard 已就绪。';
    addChip(`MongoDB v${mongo.version || 'connected'} (${mongo.latencyMs ?? 0}ms)`);
    addChip(`Redis 127.0.0.1:${redis.port}`);
    addChip(`API 127.0.0.1:${services.api?.port}`);
    addChip(`Worker 127.0.0.1:${services.worker?.port}`);
    addChip(`WS 127.0.0.1:${services.ws?.port}`);
  } else if (mongoOk && isStarting) {
    els.heroBanner.className = 'banner banner-loading';
    els.heroTitle.textContent = 'MongoDB 已连接 — 正在按序拉起 Novu 核心服务...';
    els.heroTag.textContent = '启动中';
    els.heroDesc.textContent =
      '正在按序启动 API（等待 /v1/health-check 返回 200）→ Worker 与 WebSocket，全部就绪后将自动进入 Novu 社区版 Dashboard。';
    addChip(`MongoDB v${mongo.version || ''}`);
    if (redisOk) addChip(`Redis 127.0.0.1:${redis.port}`);
  } else if (!mongoOk) {
    els.heroBanner.className = 'banner banner-warn';
    els.heroTitle.textContent = 'MongoDB 未连接 — 请启动外置 MongoDB 或配置连接地址';
    els.heroTag.textContent = '等待 MongoDB';
    els.heroDesc.textContent =
      '应用已安全进入引导模式（进程不会崩溃）。随包内置 Redis 已独立运行；请启动外置 MongoDB 8.0 或在下方输入 MONGO_URL 点击「保存并连接」，保存后将自动拉起 Novu 全部服务。';
    addChip(`尝试地址: ${mongo.displayUri || 'mongodb://127.0.0.1:27017/novu-db'}`);
    addChip(`错误码: ${mongo.errorCode || 'CONNECTION_FAILED'}`);
    if (redisOk) addChip(`内置 Redis 已就绪: 127.0.0.1:${redis.port}`);
  } else {
    els.heroBanner.className = 'banner banner-warn';
    els.heroTitle.textContent = '部分 Novu 服务未就绪 — 请查看下方服务状态并重试';
    els.heroTag.textContent = '需排查';
    els.heroDesc.textContent = 'MongoDB 与内置 Redis 已连通，但部分核心子服务未处于运行态，可点击「重启三后端」重新拉起。';
  }

  // 5-service tiles
  if (mongoOk) {
    els.svcMongo.className = 'svc-tile svc-ok';
    setPill(els.svcMongoBadge, 'ok', '已连接');
    els.svcMongoDetail.textContent = `MongoDB v${mongo.version || 'connected'} · ${mongo.latencyMs ?? 0}ms`;
    els.svcMongoMeta.textContent = mongo.displayUri || '—';
  } else {
    els.svcMongo.className = 'svc-tile svc-warn';
    setPill(els.svcMongoBadge, 'warn', '未连接');
    els.svcMongoDetail.textContent = mongo.errorCode || '连接失败';
    els.svcMongoMeta.textContent = mongo.displayUri || '—';
  }

  if (redisOk) {
    els.svcRedis.className = 'svc-tile svc-ok';
    setPill(els.svcRedisBadge, 'ok', '运行中');
    els.svcRedisDetail.textContent = `PING ${redis.latencyMs ?? 0}ms · 随包内置`;
    els.svcRedisMeta.textContent = `${redis.host}:${redis.port} · PID ${redis.pid ?? '—'}`;
  } else {
    els.svcRedis.className = 'svc-tile svc-warn';
    setPill(els.svcRedisBadge, 'warn', '异常');
    els.svcRedisDetail.textContent = redis.error || '未运行';
    els.svcRedisMeta.textContent = '—';
  }

  renderServiceTile(els.svcApi, els.svcApiBadge, els.svcApiDetail, els.svcApiMeta, services.api, '/v1/health-check ');
  renderServiceTile(els.svcWorker, els.svcWorkerBadge, els.svcWorkerDetail, els.svcWorkerMeta, services.worker, 'BullMQ 队列 ');
  renderServiceTile(els.svcWs, els.svcWsBadge, els.svcWsDetail, els.svcWsMeta, services.ws, 'Socket.IO 握手 ');

  // MongoDB Card
  setPill(els.mongoBadge, mongoOk ? 'ok' : 'warn', mongoOk ? '已连接' : '未连接');
  els.mongoUriDisplay.textContent = mongo.displayUri || '—';
  els.mongoSourceDisplay.textContent = SOURCE_LABELS[mongo.source] || mongo.source || '—';
  els.mongoVersionDisplay.textContent = mongoOk
    ? `MongoDB v${mongo.version || 'unknown'} · 延迟 ${mongo.latencyMs ?? 0} ms`
    : `连接失败（耗时 ${mongo.latencyMs ?? 0} ms）`;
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
  setPill(els.redisBadge, allReady ? 'ok' : redisOk ? 'loading' : 'warn', allReady ? '全栈就绪' : redisOk ? 'Redis 已就绪' : '异常');
  els.runtimeDisplay.textContent = `${data.runtime || 'unknown'} · ${data.origin || window.location.origin}`;
  els.redisAddrDisplay.textContent = redisOk ? `${redis.host}:${redis.port} (PID ${redis.pid})` : '未运行';
  els.redisDatadirDisplay.textContent = redis.dataDir || '—';
  els.secretsPathDisplay.textContent = data.secretsFilePath || '—';

  setCheckItem(
    els.chkProxy,
    services.api?.ok && services.ws?.ok ? 'ok' : isStarting ? 'pending' : 'warn',
    services.api?.ok && services.ws?.ok
      ? `同源反代已就绪：/v1/* → 127.0.0.1:${services.api.port}，/socket.io/* → 127.0.0.1:${services.ws.port}`
      : '等待 Novu API 与 WebSocket 就绪后激活同源反代'
  );
  setCheckItem(
    els.chkNovu,
    allReady ? 'ok' : isStarting ? 'pending' : 'warn',
    allReady
      ? '全部五项服务（MongoDB + Redis + API + Worker + WS）均健康运行，可进入 Dashboard'
      : isStarting
        ? '正在按序拉起 Novu 三后端，请稍候...'
        : '等待外置 MongoDB 连接后自动启动 Novu 三后端'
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
    setPill(els.overallBadge, 'warn', '无法访问本地后端');
    showFeedback('err', `无法获取状态：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    els.btnRefresh.disabled = false;
  }
}

async function testMongo() {
  const uri = els.mongoUrlInput.value.trim();
  if (!uri) {
    showFeedback('err', '请先输入 MongoDB 连接地址。');
    return;
  }
  els.btnTestMongo.disabled = true;
  els.btnTestMongo.textContent = '正在测试...';
  try {
    const res = await fetch('/api/setup/test-mongo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uri }),
    });
    const result = await res.json();
    if (result.ok) {
      showFeedback(
        'ok',
        `测试连接成功！MongoDB v${result.version || 'unknown'}（延迟 ${result.latencyMs ?? 0} ms），可点击「保存并连接」。`
      );
    } else {
      showFeedback('err', `测试连接失败：${result.error || '无法连接'}（${result.latencyMs ?? 0} ms）`);
    }
  } catch (err) {
    showFeedback('err', `请求失败：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    els.btnTestMongo.disabled = false;
    els.btnTestMongo.textContent = '测试连接';
  }
}

async function saveMongo(event) {
  event.preventDefault();
  const uri = els.mongoUrlInput.value.trim();
  if (!uri) {
    showFeedback('err', '请先输入 MongoDB 连接地址。');
    return;
  }
  els.btnSaveMongo.disabled = true;
  els.btnSaveMongo.textContent = '正在校验并启动...';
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
      showFeedback(
        'ok',
        `连接成功并已保存至 ${result.configFilePath}，正在拉起 Novu 核心服务...`
      );
    } else {
      showFeedback('err', `保存失败（连接未通过校验）：${result.error || '无法连接 MongoDB'}`);
    }
  } catch (err) {
    showFeedback('err', `请求失败：${err instanceof Error ? err.message : String(err)}`);
  } finally {
    els.btnSaveMongo.disabled = false;
    els.btnSaveMongo.textContent = '保存并连接';
  }
}

async function restartNovu() {
  els.btnRestartNovu.disabled = true;
  try {
    const res = await fetch('/api/setup/restart-novu', { method: 'POST' });
    const result = await res.json();
    if (res.ok && result.ok) {
      renderStatus(result);
      showFeedback('ok', '已触发 Novu 三后端重启，正在等待就绪...');
    } else {
      showFeedback('err', result.error || '重启失败');
    }
  } catch (err) {
    showFeedback('err', `重启请求失败：${err instanceof Error ? err.message : String(err)}`);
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

void fetchStatus(false);
