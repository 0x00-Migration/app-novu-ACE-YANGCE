# Novu Community Edition (Dopame OS) — 终审验收与合规审计报告

- **目标仓库**：`https://github.com/0x00-Migration/app-novu-ACE-YANGCE`（`main` 分支）
- **上游基准**：[novuhq/novu](https://github.com/novuhq/novu) `v3.21.0`（Tag commit `e5d50580db82023e2e90b5bf46eacf6e08ccaf91`，MIT License，彻底剥离 `enterprise/`）
- **终审代码提交 SHA**：`fe2fee3f2fc028a4cbcc68f112a3c738a70a1d88`
- **终审绿灯 CI Run**：[GitHub Actions Run #47059104496](https://github.com/0x00-Migration/app-novu-ACE-YANGCE/actions/runs/47059104496)（`completed` / `success`，总耗时 `10m 04s`，`acdev build` 耗时 `10.6 s`）
- **终审 `.acde` Artifact**：`package-fe2fee3f2fc028a4cbcc68f112a3c738a70a1d88`（Artifact ID `15696647264`，`298,584,793` bytes / ~284.8 MB，`154,887` 条目）

---

## 1. Star Hunter 评分项逐条自评与验收矩阵（目标 `75 / 75`）

| 评审维度 | 满分 | 验收状态与实测依据 |
| --- | :---: | --- |
| **核心功能（4 项一票否决核心闭环）** | **30** | **PASS（30/30）** — 在干净 `$ACDE_APP_DATA` 冷启动全闭环通过：（1）自托管注册登录、默认 Org/Env/In-App Integration 自动就绪、UI 退出重登、`SIGTERM` 重启（`443 ms`）自动读取落盘 `config.json` 并持久化数据；（2）新建并激活站内信工作流且刷新保留；（3）`/_playground` 触发后**不刷新页面** `<Inbox />` 实时送达（`643 ms`）；（4）关闭订阅者 In-App 偏好并刷新保留，再触发确认未收到且执行明细记录 `Step filtered by subscriber workflow preferences`。 |
| **总管能操作（语义可访问性）** | **+10** | **PASS（+10/10）** — `/_setup`、`/_playground` 全控件具名 ARIA 标签与 live region、`@novu/react <Inbox />` Shadow DOM 图标按钮补标、Dashboard `#dopame-a11y-enhancer` 注入。无头 Chrome CDP `Accessibility.getFullAXTree` 审计 4 个视图共 **78 个交互控件，0 个无名控件**，0 控制台/页面报错。 |
| **总管能调用（`acde:actions`）** | **+15** | **PASS（+15/15）** — [`acde.config.jsonc`](../acde.config.jsonc) 声明 5 项标准 Actions（`get_service_health`、`create_inapp_workflow`、`trigger_notification`、`list_inbox_notifications`、`update_subscriber_preference`），由 [`src/acde-actions.js`](../src/acde-actions.js) 通过 `acde:actions` 注册并桥接至 [`src/services/actions-bridge.ts`](../src/services/actions-bridge.ts)。在 `acdev dev --headless` 中实测 `acdev action` 全闭环通过（含非法参数校验），`0` 控制台报错，`acdev stop` 耗时 `563 ms`。 |
| **4 个实用新功能（`+5/个`）** | **+20** | **PASS（+20/20）** — （1）多订阅者实时沙盒与一键批量广播对比；（2）五服务实时健康监控、滚动日志与 MongoDB 热配置面板；（3）3 套中文预设工作流模板库与 JSON 导入/导出；（4）站内信投递与偏好拦截统计分析面板。 |
| **总计** | **75** | **75 / 75 — 零红线违规 · CI 绿灯 · Artifact 实测完整** |

---

## 2. 合规与安全终审结果

1. **开源协议与署名**：仓库根目录完整保留原项目 MIT 许可证与署名（[`LICENSE-MIT`](../LICENSE-MIT)，`Copyright (c) 2019 Noti-fire Apps Ltd.`）。
2. **企业版零残留**：
   - Git 跟踪文件：0 `enterprise/` 目录、0 `@novu/ee-*` 依赖、0 `@clerk/clerk-js` 引用、0 `VITE_NOVU_ENTERPRISE=true`。
   - [`scripts/bundle-novu.mjs`](../scripts/bundle-novu.mjs) 在打包时自动剔除 `e2e/` 与 `src/` 非运行时目录，确保构建产物中 **0 `enterprise/` 路径**。
3. **敏感信息与密钥零泄露**：Git 跟踪文件及提交历史无 `secrets.json`、`.env`、`config.json`、Token 或硬编码密码；运行时密钥自动生成于 `$ACDE_APP_DATA/secrets.json`。
4. **Linux x86_64 随包 Redis 实测（干净 `ubuntu:24.04 --platform linux/amd64` 容器）**：
   - `file vendor/redis/linux-x86_64/redis-server`：`ELF 64-bit LSB pie executable, x86-64, version 1 (SYSV), dynamically linked`
   - `ldd`：`ZERO_MISSING_SO`（仅依赖系统自带 `libc` / `libm` / `libssl` / `libcrypto`）
   - 实启验证：`PING -> +PONG`，`SIGTERM` 优雅退出。

---

## 3. 干净冷启动全场景演练实录

### 场景 A：无 MongoDB 冷启动保护（不崩溃 + 引导清晰）
- 全新空 `$ACDE_APP_DATA`、不设 `MONGO_URL`、宿主机未启动 MongoDB 条件下冷启动：
  - 总控进程稳定运行（**0 崩溃、0 控制台错误、0 页面异常**）；
  - 随包内置 Redis 独立启动并监听动态空闲端口 `127.0.0.1:54210`（`redis.ok = true`）；
  - 页面自动展示外置 MongoDB 未连接提示、Ubuntu/Docker 安装指引及 `MONGO_URL` 可视化配置表单。

![无 MongoDB 冷启动安全引导界面](./images/mongo-disconnected-guide.png)

### 场景 B：外置 Docker `mongo:8` → 页面热配置 → 4 条核心功能全闭环
- 在引导页填入动态 `mongodb://127.0.0.1:<port>/novu-db` → 点击 **「测试连接」**（`MongoDB v8.3.17` 通过）→ 点击 **「保存并连接」** 自动落盘 `$ACDE_APP_DATA/config.json` 并热拉起五服务至 `5/5 READY`。
- **核心 1（注册登录与重启持久化）**：通过 `/auth/sign-up` 注册 `judge@dopame.local` → 自动就绪 Org/Env/In-App Integration → UI 头像菜单 **Logout** 并于 `/auth/sign-in` 重新登录 → 发送 `SIGTERM`（**443 ms** 优雅退出）→ 不传 `MONGO_URL` 环境变量冷重启（自动读取落盘 `config.json`）→ 会话、环境与数据完整保留。
- **核心 2（新建激活工作流与持久化）**：通过预设模板与 JSON 导入创建 `dopame-tpl-maintenance` 与 `dopame-imported-alert` → 刷新页面验证持久化留存。
- **核心 3（不刷新页面实时送达）**：打开 `/_playground` 确认 `Socket.IO 已连通` → 向 `alice-ops` 触发通知 → **未刷新页面**，右侧 `@novu/react <Inbox />` 在 **643 ms** 内实时收到通知，未读数由 `0 → 1`。
- **核心 4（订阅者偏好关闭与拦截）**：将 `bob-pm` 对 `dopame-imported-alert` 的 In-App 偏好置为关闭 → 刷新页面验证持久关闭 → 批量广播给 `alice-ops` / `bob-pm` / `carol-dev` → `alice-ops` 与 `carol-dev` 实时送达（`45–46 ms`），`bob-pm` 未读数保持 `0`，执行日志明确记录 `Step filtered by subscriber workflow preferences`。

![阶段 5 终审冷启动全链路验证实拍（多订阅者实时收件箱与批量广播对比）](./images/coldstart-inbox-broadcast.png)

### 场景 C：4 个实用新功能与总管调用实测
- **新功能 1–4 全回归通过**：多订阅者沙盒与批量广播、五服务实时监控与三后端滚动日志、中文预设模板库与 JSON 导入导出、投递与偏好拦截统计（KPI 卡片 + 工作流维度统计 + 状态筛选明细表）。

![站内信投递与偏好拦截统计分析面板](./images/delivery-preference-analytics.png)

- **总管 `acdev action` 全套实测（`acdev dev --headless`）**：
  - `get_service_health` → `ok: true`, `novuReady: true`（5 服务全绿 + 端口/延迟/日志）
  - `create_inapp_workflow` → `ok: true`, `workflowId: "agent-action-demo"`, `active: true`
  - `trigger_notification`（第 1 次）→ `ok: true`, `acknowledged: true`
  - `list_inbox_notifications` → `ok: true`, `unreadCount: 1`, `totalCount: 1`
  - `update_subscriber_preference(enabled: false)` → `ok: true`, `channels: { in_app: false }`
  - `trigger_notification`（第 2 次静音）→ `list_inbox_notifications` 复查确认 `unreadCount: 1`、`totalCount: 1` 未增加
  - 非法参数负向测试 → 返回结构化 `{ "error": { "code": "INVALID_ARGUMENT", ... } }`
  - `acdev console --level errors`：**`0` 条报错**；`acdev stop`：**`563 ms`** 退出，0 残留进程/容器。

---

## 4. 最终绿灯 CI 与 `.acde` Artifact 直接核验结果

对 GitHub Actions 终审绿灯 Run [#47059104496](https://github.com/0x00-Migration/app-novu-ACE-YANGCE/actions/runs/47059104496) 上传的 Artifact `package-fe2fee3f2fc028a4cbcc68f112a3c738a70a1d88`（ID `15696647264`，`298,584,793` bytes）进行了完整 ZIP 中央目录（`154,887` 条目）与 `package.json` 抽取核验：

| 核验项 | 核验结果 |
| --- | --- |
| `package.json`（`acde.apps[0]`） | `[OK]` `9,761` bytes，`appId: "novu"`，`icon: "internet-mail"`，完整包含全部 5 个 `actions` |
| `web/index.html` 与 `web/_playground/{index.html,playground.js,acde-actions.js}` | `[OK]` 全部存在，本地静态文件可被 `libacde` 直接加载 |
| `backend/src/server.js` 与 `backend/index.html` | `[OK]` `71,804` bytes / `16,069` bytes |
| `backend/vendor/redis/linux-x86_64/redis-server` | `[OK]` `16,745,616` bytes（Linux x86_64 ELF） |
| `backend/vendor/novu/{api,worker,ws}/dist/main.js` | `[OK]` 三后端入口完整存在 |
| 软链接数量（`symlinks`） | **`0`**（零软链扁平打包） |
| 企业版/商业鉴权路径（`enterprise/`、`@novu/ee-*`、`@clerk/clerk-js`） | **`0`** |
| 原生 `bcrypt` 包 | **`0`**（已全量替换为纯 JS `bcryptjs`） |
| `.node` 原生插件 | **`1`**（仅保留白名单内的 Linux x64 标准 N-API `@img/sharp-linux-x64`，**0 V8-ABI 插件**） |
