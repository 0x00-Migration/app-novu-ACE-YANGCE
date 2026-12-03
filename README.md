# Novu Community Edition for Dopame OS (`acde`)

将开源通知基础设施平台 **Novu 社区版（Community Edition `v3.21.0`）** 完整迁移至 Dopame OS 桌面应用生态（`acdev 1.2.3` + `Bun 1.4.5`），内置单入口同源网关、随包 Linux x86_64 Redis、纯 JS 鉴权栈、外置 MongoDB 无崩溃引导热配置、实时 `@novu/react <Inbox />` 多订阅者站内信测试台，以及面向 Dopame OS 总管 AI 的全链路语义可访问性（`+10`）与 5 项标准 `acde:actions` 声明调用接口（`+15`）。

> 终审实测明细、合规扫描与效果图请直接查阅：[**终审验收与合规审计报告**](./docs/final-acceptance-report.md)

---

## 1. 原项目信息与许可证声明

- **原项目仓库**：[novuhq/novu](https://github.com/novuhq/novu)
- **锁定上游版本**：`v3.21.0`（官方 Git Tag commit `e5d50580db82023e2e90b5bf46eacf6e08ccaf91`）
- **原项目许可证与署名**：MIT License（Copyright (c) 2019 Noti-fire Apps Ltd.），完整许可证正文保留于仓库根目录 [`LICENSE-MIT`](./LICENSE-MIT)。
- **企业版彻底剥离声明**：
  - 仅保留开源 MIT 社区版 4 个核心包：`@novu/api-service`、`@novu/worker`、`@novu/ws`、`@novu/dashboard`。
  - 构建流程通过 `scripts/prepare-upstream.mjs` 彻底删除上游 `enterprise/` 目录，并通过 [`patches/0001-phase0-strip-enterprise-and-community-build.patch`](./patches/0001-phase0-strip-enterprise-and-community-build.patch) 移除所有 `@novu/ee-*` 依赖与 `@clerk/clerk-js` 商业云鉴权引用，强制以 `VITE_SELF_HOSTED=true`、`VITE_NOVU_ENTERPRISE=false` 构建纯社区自托管版。
  - 最终 `.acde/` 产物与仓库代码均验证 **0 `enterprise/` 目录、0 `@novu/ee-*`、0 `@clerk/clerk-js`、0 原生 `.node` 模块、0 原生 `bcrypt`**。

---

## 2. 迁移改造说明（改了什么 & 为什么）

### 2.1 上游社区版补丁（`patches/`）
所有对 Novu 上游的最小化改动均以可复现的标准 patch 维护在 [`patches/`](./patches/)：
1. **[`patches/0001-phase0-strip-enterprise-and-community-build.patch`](./patches/0001-phase0-strip-enterprise-and-community-build.patch)**
   - **改动**：从 `pnpm-workspace.yaml` 与核心包 `package.json` 移除 `enterprise/` 及 `@novu/ee-*` 引用，确保社区版在彻底删除 `enterprise/` 后仍能无报错编译构建。
2. **[`patches/0002-phase1-replace-bcrypt-with-bcryptjs.patch`](./patches/0002-phase1-replace-bcrypt-with-bcryptjs.patch)**
   - **改动**：将 `apps/api` 与 `libs/testing` 中的原生 V8 C++ 插件 `bcrypt` 替换为纯 JavaScript 实现 `bcryptjs@^2.4.3`，兼容所有密码哈希校验逻辑。
   - **原因**：Dopame OS 后端运行于 **Bun 1.4.5**（JSC 引擎），不兼容依赖 V8 C++ ABI 的 `.node` 原生模块。
3. **[`patches/0003-phase2-bun-loopback-and-telemetry-guard.patch`](./patches/0003-phase2-bun-loopback-and-telemetry-guard.patch)**
   - **改动**：强制 `apps/api`、`apps/worker`、`apps/ws` 仅绑定 `127.0.0.1`（禁止 `0.0.0.0`），并禁用非必需的商业遥测/APM（New Relic / Sentry / OTel），避免本地桌面环境无谓外联与崩溃。

### 2.2 Dopame OS 总控网关与构建管线
- **五服务总控网关（[`src/server.ts`](./src/server.ts)、[`src/services/novu.ts`](./src/services/novu.ts)、[`src/services/redis.ts`](./src/services/redis.ts)、[`src/services/mongo.ts`](./src/services/mongo.ts)、[`src/services/secrets.ts`](./src/services/secrets.ts)）**：
  - 按序拉起并托管内置 Redis → 外置 MongoDB 探测 → Novu API → 并行拉起 Worker & WebSocket；所有子进程均清理 `ACDE_APP_SOCKETS` / `NODE_OPTIONS` / `BUN_*`，避免 `acde-listen.js` 劫持子进程 TCP 端口。
  - 统一同源反代 `/v1/*`、`/v2/*`、`/openapi*` → API，`/socket.io/*`（含 HTTP 轮询与 WebSocket Upgrade）→ WS；静态托管社区版 Dashboard 并动态注入 `window._env_`（同源地址）与离线安全处理（移除阻塞渲染的第三方字体 CDN 外链，并采用带精确 `Content-Length` 的缓冲输出避免 Bun 流阻塞）。
  - 自动生成并持久化 `JWT_SECRET`、`NOVU_SECRET_KEY` 及 32 位 `STORE_ENCRYPTION_KEY` 至 `$ACDE_APP_DATA/secrets.json`。
- **可复现零软链打包（[`scripts/prepare-upstream.mjs`](./scripts/prepare-upstream.mjs)、[`scripts/bundle-novu.mjs`](./scripts/bundle-novu.mjs)、[`scripts/build-playground.mjs`](./scripts/build-playground.mjs)）**：
  - 从 `novuhq/novu` `v3.21.0` 干净克隆、剥离 `enterprise/`、打入补丁、构建 4 个核心包，通过 `pnpm deploy` 导出生产依赖后执行扁平化零软链提升（`flattenPnpmToHoistedNodeModules()`，按祖先可见版本精确解决多版本冲突，彻底消除 6,900+ pnpm 软链及 `.acde/` zip 打包膨胀），剔除非运行时 `e2e/`/`src/` 及 `.node` 文件，并同步编译 `/_playground` 静态 IIFE 包与 `acde-actions.js`。

---

## 3. 服务与运行时说明

### 3.1 随包内置 Redis 7.4.12（Linux x86_64）
- 二进制路径：`vendor/redis/linux-x86_64/redis-server`（已验证 `ELF 64-bit x86-64`，干净 `ubuntu:24.04` amd64 下 `ldd` 零缺失 `.so`，`PING -> +PONG` 实测通过）。
- 运行时仅绑定 `127.0.0.1` **动态空闲端口**（绝不硬编码 6379，绝不绑定 `0.0.0.0`），持久化目录位于 `$ACDE_APP_DATA/redis`。
- 应用退出（`SIGTERM` / `acdev stop`）时按 `WS → Worker → API → Redis` 顺序优雅退出，实测总退出耗时 **`< 1s`**（满足 `< 3s` 要求），零残留进程。

### 3.2 外置 MongoDB（严禁打包，需在宿主机现场安装/启动）
- **版本要求**：推荐 **MongoDB 8.0**（单节点即可，**无需副本集**）。
- **连接探测优先级**：
  1. 环境变量 `MONGO_URL`
  2. 持久化配置 `$ACDE_APP_DATA/config.json`（可通过 `/_setup` 页面热配置保存）
  3. 自动探测本地 Unix Socket：`/tmp/mongodb-27017.sock`
  4. 自动探测默认 TCP：`mongodb://127.0.0.1:27017/novu-db`
- **未启动 MongoDB 时的保护机制**：应用**绝不崩溃**，安全进入引导配置界面（`/` 与 `/_setup`），内置 Redis 保持独立健康运行，页面提供清晰的安装与启动指引（Ubuntu `mongodb-org` / Docker `mongo:8` 一键命令）与可视化连接表单，填入 `MONGO_URL` 点击 **「测试连接」→「保存并连接」** 后自动落盘至 `$ACDE_APP_DATA/config.json` 并热拉起 Novu 三后端。
- **快速启动外置 MongoDB（Docker 示例）**：
  ```sh
  docker run -d --name novu-mongo \
    -p 127.0.0.1:27017:27017 \
    -v novu-mongo-data:/data/db \
    mongo:8
  ```

---

## 4. 4 项核心功能验收步骤（30 分基础分）

1. **核心 1：自托管账号注册登录与数据持久化**
   - 启动应用（确保外置 MongoDB 已连通，五服务 5/5 READY）→ 进入 Novu 社区版控制台 `/auth/sign-up`。
   - 填写姓名、邮箱、密码与组织名称完成注册 → 自动初始化默认 Organization、Development / Production 环境及激活态 In-App Integration（`providerId: "novu"`）。
   - 点击右上角用户头像 → **Logout** 退出 → 在 `/auth/sign-in` 使用同一账号重新登录。
   - 彻底关闭并重启应用（`SIGTERM` / `acdev stop` 后重新启动，使用相同 `$ACDE_APP_DATA` 与 MongoDB）→ 验证用户会话、组织、环境、Integration 与工作流数据完整保留。
2. **核心 2：创建并激活站内信工作流**
   - 在 Workflows 页面点击 **Create workflow**，填写名称与标识符（如 `dopame-inapp-demo`）创建工作流。
   - 点击画布 `+`（添加步骤）→ 选择 **In-App**，配置标题（如 `{{payload.subject}}`）与正文（如 `{{payload.body}}`）并确保工作流处于激活状态。
   - 刷新页面，确认工作流与 In-App 步骤完整持久化。
3. **核心 3：测试页触发通知，收件箱不刷新实时收到**
   - 点击 Dashboard 右下角悬浮导航 **「站内信测试台」**（或 `/_setup` 顶栏 **「打开站内信测试台」**）进入 `/_playground`。
   - 确认状态栏显示 **「Socket.IO 已连通」**、未读数为 `0`，选择已激活的站内信工作流，点击 **「触发站内信通知」**。
   - **不刷新页面**：观察右侧真实挂载的 `@novu/react <Inbox />` 在数百毫秒内实时弹出新站内信，未读数自动变为 `1`，触发历史记录显示实时送达耗时（ms）。
4. **核心 4：修改订阅者通知偏好后，再次触发不再收到**
   - 在 `/_playground` 右下角订阅者偏好控制区（或 `<Inbox />` 右上角齿轮偏好面板），点击对应工作流的 **「关闭站内信」**，确认状态变为 **「In-App：已关闭」**。
   - **刷新 `/_playground` 页面**，确认关闭状态持久化生效。
   - 使用同一订阅者再次点击 **「触发站内信通知」**，等待 5–8 秒不刷新：确认 `<Inbox />` 无新消息、未读数不变；点击 **「查看活动日志」** 或切至「投递与偏好拦截统计」标签页，确认 Novu `/v1/notifications` 执行明细记录 `status: "canceled"` 且包含 **`Step filtered by subscriber workflow preferences`**。

---

## 5. 4 个实用新功能与验证步骤（`+20` 分）

1. **新功能 1：多订阅者站内信实时沙盒与一键批量广播**（`/_playground` → 标签页「1. 多订阅者实时沙盒」）
   - **用途**：内置多角色订阅者（`alice-ops` 运维值班、`bob-pm` 产品经理、`carol-dev` 研发工程师、`dopame-demo-subscriber`）并支持自定义添加新订阅者；切换角色时右侧 `<Inbox />` 与独立偏好面板无缝切换。
   - **验证步骤**：切至 `bob-pm` 关闭工作流 In-App 偏好；添加自定义订阅者（如 `dave-qa`）；勾选多个订阅者点击 **「一键批量广播」** → 下方对比表实时显示 `alice-ops`/`carol-dev`/`dave-qa` 为 **「已送达」**，而 `bob-pm` 为 **「偏好已拦截」**（`Step filtered by subscriber workflow preferences`）。
2. **新功能 2：五服务实时健康监控、滚动日志与 MongoDB 热配置面板**（`/_setup`）
   - **用途**：同屏实时监控外置 MongoDB、内置 Redis、Novu API、Worker、WebSocket 五项服务的在线态、动态 `127.0.0.1` 端口、PID、启动耗时、实时探测延迟及三后端最近滚动日志摘要（支持 API / Worker / WS 标签切换与 5 秒自动刷新开关），并随时支持修改 `MONGO_URL` 测试、保存落盘与热重启三后端。
   - **验证步骤**：访问 `/_setup` 查看五服务绿灯卡片、切换 `Novu API` / `Novu Worker` / `Novu WebSocket` 日志标签、切换 **「自动刷新 (5s)」** 开关，并可点击 **「测试连接」** / **「重启三后端」**。
3. **新功能 3：站内信工作流中文预设模板库 & JSON 导入/导出**（`/_playground` → 标签页「2. 预设模板库与 JSON 导入/导出」）
   - **用途**：内置 3 套高频中文站内信模板（`系统维护公告` `dopame-tpl-maintenance`、`审批待办提醒` `dopame-tpl-approval`、`任务状态变更` `dopame-tpl-task-status`），一键调用 `POST /v2/workflows` 创建即用；同时支持将当前环境工作流导出为标准 JSON（`dopame-novu-workflows/v1`，支持下载 `.json`），并支持粘贴 JSON 自动校验、新建或覆盖更新工作流。
   - **验证步骤**：点击任一模板 **「一键创建并激活」** → 点击 **「导出当前环境 JSON」** 查看标准配置 → 点击 **「填充示例 JSON」** 并点击 **「校验并导入到 Novu」**，确认返回新建/更新统计并在沙盒下拉框立即可触发。
4. **新功能 4：站内信投递与偏好拦截统计分析面板**（`/_playground` → 标签页「3. 投递与偏好拦截统计」）
   - **用途**：实时聚合 Novu `/v1/notifications` 执行明细与实时到达耗时样本，以 6 张核心 KPI 卡片（总触发次数、成功送达数、偏好拦截/跳过数、执行失败数、实际送达率、平均实时耗时）、按工作流维度统计表及状态筛选明细表（全部 / 已送达 / 偏好已拦截 / 失败）直观量化通知触达与偏好拦截效果。
   - **验证步骤**：在沙盒触发普通与静音通知后切至本标签页，核对 6 项 KPI 指标、按工作流统计表，点击 **「偏好已拦截」** 筛选按钮确认精准过滤出被订阅者偏好拦截的记录。

---

## 6. Dopame OS 总管 AI 适配说明（`+10` + `+15` 分）

### 6.1 总管能操作（`+10` 分）— 全链路语义可访问性
- **全页面语义完善**：`/_setup` 与 `/_playground` 全部交互控件均配置清晰非空 accessible name（`<label for>` / `aria-label` / 文本）、标准 ARIA 角色（`role="tablist"`、`role="tab"`、`role="tabpanel"`、`role="switch"`、`aria-pressed`、`aria-checked`）与实时状态通知区（`role="status"` / `role="alert"` / `aria-live="polite"`）。
- **Dashboard & `<Inbox />` 纯图标按钮增强**：`src/server.ts` 注入 `#dopame-a11y-enhancer`（`MutationObserver`）为 Novu Dashboard 纯图标按钮（用户头像菜单、添加工作流步骤按钮等）自动补齐 `aria-label`；`src/playground/main.tsx` 同步为 `@novu/react <Inbox />` / `<Bell />` Shadow DOM 内的纯图标按钮补齐中文 `aria-label`。
- **实测结果**：通过无头 Chrome CDP `Accessibility.getFullAXTree` 审计 `/_setup` 及 `/_playground` 全部 3 个标签页共 **78 个交互控件**，断言 **0 个无名交互控件**。

### 6.2 总管能调用（`+15` 分）— 5 项标准 `acde:actions`
在 [`acde.config.jsonc`](./acde.config.jsonc) 的 `actions` 中声明、通过 [`src/acde-actions.js`](./src/acde-actions.js)（打包为本地静态模块 `.acde/web/_playground/acde-actions.js`）经 `import { actions } from 'acde:actions'` 注册，并透传 `call.signal` 与 `call.progress` 至 [`src/services/actions-bridge.ts`](./src/services/actions-bridge.ts)：

| Action 名称 | 权限标注 | 核心入参 | 核心出参 | 用途说明 |
| --- | --- | --- | --- | --- |
| `get_service_health` | `readOnly: true` | `{ refreshMongo? }` | `{ novuReady, mongo, redis, services, origin, configSource }` | 查询五项核心服务实时健康状态、端口、延迟与日志（未登录/未连 MongoDB 亦可调用） |
| `create_inapp_workflow` | `readOnly: false` | `{ name, workflowId, subject, body, description? }` | `{ id, workflowId, name, active, status, stepsCount }` | 在当前 Development 环境创建并激活带 In-App 步骤的工作流 |
| `trigger_notification` | `readOnly: false` | `{ workflowId, subscriberId, payload? }` | `{ acknowledged, transactionId, status, workflowId, subscriberId }` | 向指定订阅者触发工作流并下发 JSON payload |
| `list_inbox_notifications` | `readOnly: true` | `{ subscriberId, limit?, read? }` | `{ subscriberId, unreadCount, totalCount, notifications }` | 查询指定订阅者的站内信列表与未读数 |
| `update_subscriber_preference` | `readOnly: false` | `{ subscriberId, workflowId, enabled }` | `{ subscriberId, workflowId, enabled, channels }` | 开关指定订阅者对特定工作流的 `in_app` 接收偏好 |

**`acdev action` 直接验收命令示例**（在 `acdev dev --headless` 运行并完成登录后执行）：
```sh
# 1. 检查五服务健康状态
acdev action novu get_service_health '{"refreshMongo":true}'

# 2. 创建并激活站内信工作流
acdev action novu create_inapp_workflow '{"name":"Agent 站内信测试","workflowId":"agent-action-demo","subject":"Agent 通知：{{payload.title}}","body":"{{payload.message}}"}'

# 3. 触发通知给指定订阅者
acdev action novu trigger_notification '{"workflowId":"agent-action-demo","subscriberId":"agent-sub-01","payload":{"title":"验收测试","message":"通过 acdev action 实时触发"}}'

# 4. 查询订阅者收件箱与未读数（预期 unreadCount=1）
acdev action novu list_inbox_notifications '{"subscriberId":"agent-sub-01"}'

# 5. 关闭该订阅者对该工作流的站内信偏好
acdev action novu update_subscriber_preference '{"subscriberId":"agent-sub-01","workflowId":"agent-action-demo","enabled":false}'

# 6. 再次触发并复查收件箱（预期 unreadCount 保持 1，新通知被偏好过滤）
acdev action novu trigger_notification '{"workflowId":"agent-action-demo","subscriberId":"agent-sub-01","payload":{"title":"静音测试","message":"不应送达"}}'
sleep 3
acdev action novu list_inbox_notifications '{"subscriberId":"agent-sub-01"}'
```

---

## 7. 本地复现构建与 CI 说明

- **锁定工具链版本**：
  - Node.js `22.23.5`
  - pnpm `11.28.2`
  - Bun `1.4.5`
  - acdev `1.2.3`
- **从零复现构建与打包命令**：
  ```sh
  bun install --frozen-lockfile
  node scripts/prepare-upstream.mjs   # 克隆 v3.21.0、剥离 enterprise/、打 patch、构建 4 包并零软链打包 vendor/novu/
  acdev check --platform linux        # 校验 acde.config.jsonc（含 5 个 actions）与 Linux 能力
  acdev build                         # 生成 .acde/ 标准产物包
  acdev dev --headless                # 在 Dopame OS 运行时中启动自测
  ```
- **GitHub Actions CI**：见 [`.github/workflows/check.yml`](./.github/workflows/check.yml)，每次推送 `main` 均在干净 `ubuntu-24.04` Runner 上执行完整上游可复现构建、`acdev check --platform linux`、`acdev build` 并上传 `.acde/` Artifact（`package-<sha>`）。

---

## 8. AI 工具使用声明

本项目在开发与自动化验收过程中使用了 **Orca / Antigravity / Gemini** 辅助代码编写、补丁维护与端到端测试验证。全部设计与实现严格遵守赛事合规要求：
- 未将任何未公开文档、内部资料或敏感凭据提供给外部 AI 服务；
- 所有代码、补丁、构建产物与测试用例均经过本地及 GitHub Actions 真实环境全链路实测核验。
