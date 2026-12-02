const SOURCE_LABELS = {
  env: '环境变量 (MONGO_URL)',
  config: '已持久化配置 ($ACDE_APP_DATA/config.json)',
  'auto-socket': '自动探测 (AF_UNIX Socket)',
  'auto-tcp': '自动探测 (默认 TCP 127.0.0.1:27017)',
  custom: '手动输入',
};

const els = {
  overallBadge: document.getElementById('overall-badge'),
  btnRefresh: document.getElementById('btn-refresh'),
  heroBanner: document.getElementById('hero-banner'),
  heroTitle: document.getElementById('hero-title'),
  heroTag: document.getElementById('hero-tag'),
  heroDesc: document.getElementById('hero-desc'),
  heroMeta: document.getElementById('hero-meta'),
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
  redisPidDisplay: document.getElementById('redis-pid-display'),
  redisDatadirDisplay: document.getElementById('redis-datadir-display'),
  runtimeDisplay: document.getElementById('runtime-display'),
  chkRedis: document.getElementById('chk-redis'),
  chkMongo: document.getElementById('chk-mongo'),
  chkNovu: document.getElementById('chk-novu'),
  installGuideSection: document.getElementById('install-guide-section'),
};

let userEditedInput = false;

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

function renderStatus(data) {
  const mongo = data.mongo || {};
  const redis = data.redis || {};
  const mongoOk = Boolean(mongo.ok);
  const redisOk = Boolean(redis.ok);
  const allReady = Boolean(data.novuReady);

  // Top overall badge
  if (allReady) {
    setPill(els.overallBadge, 'ok', '基础设施已就绪');
  } else if (!mongoOk) {
    setPill(els.overallBadge, 'warn', 'MongoDB 未连接');
  } else {
    setPill(els.overallBadge, 'warn', '部分依赖未就绪');
  }

  // Hero banner
  els.heroMeta.innerHTML = '';
  const addChip = (text) => {
    const span = document.createElement('span');
    span.className = 'meta-chip';
    span.textContent = text;
    els.heroMeta.appendChild(span);
  };

  if (mongoOk) {
    els.heroBanner.className = 'banner banner-ok';
    els.heroTitle.textContent = 'MongoDB 已连接 · Novu 基础设施就绪';
    els.heroTag.textContent = allReady ? 'READY' : 'MONGODB OK';
    els.heroDesc.textContent =
      '外置 MongoDB 与随包内置 Redis 均已连通，配置已持久化至 $ACDE_APP_DATA/config.json，已具备拉起 Novu API / Worker / WS / Dashboard 核心服务的前置条件。';
    addChip(`MongoDB v${mongo.version || '已连接'} (${mongo.latencyMs ?? 0} ms)`);
    addChip(`地址: ${mongo.displayUri || '—'}`);
    if (redisOk) {
      addChip(`内置 Redis: ${redis.host}:${redis.port} (${redis.latencyMs ?? 0} ms)`);
    }
  } else {
    els.heroBanner.className = 'banner banner-warn';
    els.heroTitle.textContent = 'MongoDB 未连接 — 请启动外置 MongoDB 或配置连接地址';
    els.heroTag.textContent = '等待 MongoDB';
    els.heroDesc.textContent =
      '应用已安全进入引导模式（进程不会崩溃）。随包内置 Redis 已独立运行；请按下方指引启动 MongoDB 8.0，或在下方输入自定义 MONGO_URL 后点击「测试连接」与「保存并连接」。';
    addChip(`尝试地址: ${mongo.displayUri || 'mongodb://127.0.0.1:27017/novu-db'}`);
    addChip(`错误码: ${mongo.errorCode || 'CONNECTION_FAILED'}`);
    if (redisOk) {
      addChip(`内置 Redis 已就绪: ${redis.host}:${redis.port}`);
    }
  }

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

  // Redis Card
  setPill(els.redisBadge, redisOk ? 'ok' : 'warn', redisOk ? '已就绪 (Running)' : '未启动');
  els.redisAddrDisplay.textContent = redisOk ? `${redis.host}:${redis.port}` : '未运行';
  els.redisPidDisplay.textContent = redisOk
    ? `PID ${redis.pid} · PING ${redis.latencyMs ?? 0} ms`
    : redis.error || '不可用';
  els.redisDatadirDisplay.textContent = redis.dataDir || '—';
  els.runtimeDisplay.textContent = `${data.runtime || 'unknown'} · ${data.appDataDir || '—'}`;

  // Readiness Checklist
  setCheckItem(
    els.chkRedis,
    redisOk ? 'ok' : 'warn',
    redisOk
      ? `随包内置 Redis 已就绪（${redis.host}:${redis.port}，动态空闲端口）`
      : `随包内置 Redis 未启动：${redis.error || '未知错误'}`
  );
  setCheckItem(
    els.chkMongo,
    mongoOk ? 'ok' : 'warn',
    mongoOk
      ? `外置 MongoDB v${mongo.version || ''} 已连通（${mongo.displayUri}）`
      : `外置 MongoDB 未连接（${mongo.displayUri || '未配置'}）`
  );
  setCheckItem(
    els.chkNovu,
    allReady ? 'ok' : 'pending',
    allReady
      ? 'Novu 核心服务（API / Worker / WS / Dashboard）已满足全部启动前置条件'
      : '等待外置 MongoDB 就绪后再拉起 Novu 核心服务'
  );

  // Keep install guide visible when disconnected; subtly de-emphasize when connected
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
  els.btnSaveMongo.textContent = '正在校验并保存...';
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
        `连接成功并已持久化保存至 ${result.configFilePath}（MongoDB v${result.mongo?.version || ''}）。`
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

void fetchStatus(false);
