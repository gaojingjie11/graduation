# 二级导航、运维协同工作台、单栏 AI 会话与加密审计界面升级设计文档

- **文档日期**：2026-12-03
- **适用分支与基线**：`design/timeline-workspace`（改版前存档标签 `pre-ui-overhaul-2026-12-03` / `6486061`）
- **设计目标**：解决平台一级导航拥挤、工单/班次通报/协查申请缺少人工管理入口、AI 工作台双层左侧栏冲突与切换设备强制新建会话问题，并全面提升「加密与凭证 (`/security`)」「审计与性能 (`/audit-bench`)」的交互完整度与答辩展示表现力。

---

## 1. 设计范围与核心决策

| 模块 | 现状痛点 | 定稿方案 |
| :--- | :--- | :--- |
| **全局左侧导航** | 9 个一级入口平铺拥挤，滑块按固定行高硬编码，无法容纳新业务入口 | 收敛为 **「产线总览 + 三个可折叠二级分组（生产监控 / 现场运维 / 安全与治理）+ 底部独立 AI 分析」**；窄栏（`68px`）态支持悬浮弹出二级菜单 |
| **运维协同（`/operations`）** | 工单、班次通报、协查申请仅藏在 `/agent` 左下角只读抽屉，无人工创建与状态流转界面 | 新建二级路由 `/operations`，顶部居中胶囊切换 **「检修工单 \| 班次通报 \| 协查申请」**，补齐 Go 人工会话直连写接口，与 AI 动作提案实时互通 |
| **AI 分析工作台（`/agent`）** | ① 平台主侧栏（`200px`）与 AI 会话左栏（`228px`）双栏并排且出现 3 个折叠按钮；② 切换设备下拉框即清空并新建会话 | ① **砍掉 AI 内层左栏**，改为对话头左上角 **「当前会话标题 ▾ 下拉浮层（历史会话 / 删除 / 最近删除恢复）+ 新建会话按钮」**；② 左下角设备选择改为**「当轮关注范围」**，同会话内切换设备不新建会话，真实权限以账号当次实时授权为准 |
| **加密与凭证（`/security`）** | 沙箱四场景仅输出一行文字，且场景 D 未执行双密钥分量强拼后的格 CP-ABE 解密与 AES-GCM 拦截展示；策略矩阵无密钥联动 | 升级沙箱为**分步密码学证据卡**（补齐 `sandbox.py` 场景 D 的三步抗合谋实算与 `oHash` 对比）；支持点击已签发主体密钥在 `SPMGen` 小策略矩阵中高亮命中行并校验重构和 `(1, 0, ...)` |
| **审计与性能（`/audit-bench`）** | 微基准漏展示 `publicKeyBytes / subjectKeyBytes / ciphertextBytes` 体积对比；横条图不直观；审计表主列缺目标资源且使用原生 `datetime-local` | 微基准补齐**公钥 / 私钥 / 密文大小**指标切换，升级为 ECharts 双方案分组对比图；审计表将「目标资源」提至主列，统一使用 Element Plus 日期时间范围与 `/system` 同款胶囊开关 |

---

## 2. 模块详细设计

### 2.1 全局二级折叠导航（`frontend/src/view/layOut/side/index.vue` & `nav/index.vue`）

1. **菜单层级与权限映射**：
   - **产线总览**：`/homePage`（需 `assets.read`，一级直达）
   - **生产监控**（任一子项可见则显示分组）：
     - `设备台账`（`/device`，`assets.read`）
     - `数据趋势`（`/dataCenter`，`assets.read`）
     - `时空回放`（`/replay`，`telemetry.read`）
   - **现场运维**（聚合显示异常设备角标）：
     - `告警中心`（`/alerts`，`alarms.read`）
     - `运维协同`（`/operations`，任意已登录且非强制改密账号可见；内部按功能细分权限）
   - **安全与治理**：
     - `加密与凭证`（`/security`，`assets.read`）
     - `审计与性能`（`/audit-bench`，`assets.read`）
     - `系统管理`（`/system`，`access.manage`）
   - **底部独立区**：`AI 分析`（`/agent`，`analysis.use`）
2. **展开与窄栏行为**：
   - 宽栏模式（`200px`）：默认展开当前路由所属分组，支持点击组标题独立展开/收起（状态持久化至 `sessionStorage`）；移除固定 `44px * index` 滑块，改为子项精准高亮态。
   - 窄栏折叠模式（`68px`）：仅渲染一级图标，悬停或点击分组图标时通过无边框毛玻璃浮层（Popover）展示该组二级链接，全局仅保留顶栏左上角**唯一一个**侧栏折叠按钮。
   - 顶栏面包屑（`nav/index.vue`）：同步支持二级路径显示（如 `现场运维 / 运维协同`、`安全与治理 / 加密与凭证`），并将 `/operations`、`/security`、`/audit-bench` 纳入统一的工作区边距规范。

---

### 2.2 「运维协同 (`/operations`)」工作台与后端接口

#### 后端接口扩展（`backend/router/thesis/actions.go` & `backend/service/thesis/actions.go`）
所有新增人工写接口均挂载在 `secure`（人类登录 JWT）路由组下，**显式拒绝携带 `X-Agent-Delegation` 的智能体委派请求**，并复用 `actionTransaction`（`pgx.Serializable`）与 `validateActionRecords` / `executeAction`：

1. **权限解耦（`authorizeHumanAction`）**：
   - 原 `authorizeAction` 面向 AI 提案，强制要求设备同时具备 `analysis.use`。新增 `authorizeHumanAction(access, kind, payload)`（或传入 `requireAnalysis bool`）：
     - `create_workorder` / `update_workorder`：校验目标设备 `access.Allows(deviceCode, ManageWorkorders)`；若附带 `alertId`，校验与设备匹配。
     - `publish_notice`：全车间通报（`groupId == "" && deviceCode == ""`）校验平台 `access.manage`；分组或单机通报校验在该分组至少一台设备或目标单机上具备 `workorder.manage`。
     - `request_access`：对所有已完成初始改密的登录账号开放，校验目标角色属于非平台管理角色（复用 `requestableRolesSQL`），且 `groupId` 与 `deviceCode` 二选一有效。
2. **新增 HTTP 路由**：
   - `POST /api/thesis/workorders`：请求体 `{ deviceCode, alertId?, title, summary, priority, checklist? }` → 创建工单并返回新工单记录。
   - `PATCH /api/thesis/workorders/:id`：请求体 `{ deviceCode, status }`（`open | in_progress | resolved | closed`）→ 流转工单状态。
   - `POST /api/thesis/notices`：请求体 `{ groupId?, deviceCode?, title, content, severity }`（`info | warning | important`）→ 发布班次通报。
   - `GET /api/thesis/access-requests/options`：返回 `{ groupRoles: RequestableGroupRole[], devices: { code, name, groupId, groupName }[] }`（仅含公开资产编码与中文名，不含任何采样读数或阈值）。
   - `POST /api/thesis/access-requests`：请求体 `{ groupId?, deviceCode?, roleId, reason }` → 创建 `pending` 协查申请。
   - 保留既有 `GET /workorders`、`GET /notices`、`GET /access-requests` 与管理员 `POST /access-requests/:id/decision`。

#### 前端界面（`frontend/src/view/thesis/OperationsWorkspace.vue`）
- 顶部采用与 `/system` 一致的 38px 居中胶囊切换器（`检修工单` / `班次通报` / `协查申请`，支持路由 query `?tab=workorders|notices|requests` 深链跳转）。
- **检修工单页签**：按状态（全部/待处理/处理中/已解决/已关闭）与授权设备筛选；具备 `workorder.manage` 设备权限时显示「新建检修工单」按钮（抽屉/弹窗表单），每行提供合法下一步状态快捷流转按钮。
- **班次通报页签**：按重要程度与范围展示通报卡片；具备任一设备 `workorder.manage` 或 `access.manage` 时显示「发布班次通报」（可选本组/单机，管理员可选全车间）。
- **协查申请页签**：顶部清晰引导“需要跨班组排查设备时，可按设备组或单机申请临时角色授权”；右侧「发起协查申请」支持选择「按设备组」或「按具体设备」+ 角色中文名 + 申请事由；列表中普通成员查看本人申请进度，管理员（`access.manage`）查看全员申请并直接点击「批准 / 驳回」（批准后自动刷新全局会话权限版本）。
- **与 `/agent` 打通**：移除 `/agent` 底部冗余的 `BusinessRecords` 抽屉入口；`AgentActionCards.vue` 在用户确认执行工单/通报/协查提案后，展示「前往运维协同查看 →」深链按钮。

---

### 2.3 单栏 AI 分析工作台与轮次级设备焦点（`AgentWorkbench.vue` & `agent-service`）

#### 消除双层左侧栏
- 移除 `AgentWorkbench.vue` 内的 `<aside class="conversation-rail">`、遮罩层以及 2 个内部收起按钮，释放 `228px` 横向画布宽度。
- 在 `.conversation-header-left` 放置：
  1. **会话切换触发器（`.conversation-switcher`）**：显示当前会话标题 + 轮数角标 + 下拉箭头 `▾`；点击弹出 `360px` 宽的定位浮层面板（内含「历史会话」与「最近删除」两个轻量页签，保留刷新、单条删除、一键恢复全部既有能力）。
  2. **独立「+ 新建会话」按钮**：位于标题切换器右侧，一键开启空白对话。

#### 修复设备切换自动建新会话问题
1. **后端（`agent-service/src/server.ts` & `store.ts`）**：
   - `POST /api/agent/conversations/:id/messages` 新增可选字段 `deviceCode?: string`（空字符串表示「全部授权设备」）。
   - 发送消息时调用 `await verifyDevice(api, deviceCode)` 校验所选设备（若非空）属于该账号**当次实时有效授权设备**；将该 `deviceCode` 写入本轮新建的 `task.deviceCode`，并同步更新 `agent_conversations.device_code` 作为该会话最近一次关注设备。
   - `startTask` 中不再用旧的 `conversation.deviceCode` 锁死整段会话：若历史会话上次聚焦某设备但该设备已被撤权，只要账号仍有 `analysis.use`，前端自动回落到 `""`（全部当前授权设备）即可在原会话继续提问。
2. **前端（`AgentWorkbench.vue` & `api/thesis/agent.ts`）**：
   - `changeDeviceScope(code)` 仅更新 `deviceCode.value = code`，**彻底移除 `if (selectedId.value) newConversation()`** 及下拉菜单头部的“切换范围会开启新会话”提示，改为“限定本轮优先聚焦设备（默认全部授权设备）”。
   - `sendConversationMessage(conversationId, prompt, reasoningLevel, deviceCode)` 将当前选中的 `deviceCode` 传给后端。

---

### 2.4 「加密与凭证 (`/security`)」与「审计与性能 (`/audit-bench`)」升级

#### `/security`（`SecurityWorkspace.vue` + `crypto-service/src/rcr/sandbox.py` + `vault_security.go`）
1. **补齐场景 D 的密码学强拼实算与分步返回结构**：
   - 升级 `sandbox.py`：对 A / B / C / D 四场景统一返回结构化验证明细 `steps` 与凭证摘要：
     - `policy`：目标策略表达式；
     - `subjects`：参与测试的每把沙箱私钥的 `{ label, attributes, oHashPrefix, policyMatched }`；
     - `collusionCheck`（场景 D 专属）：`{ unionAttributes, unionMatched: true, distinctVectors: true, splicedDecapsAttempted: true, gcmAuthPassed: false, leakedBytes: 0 }`——在 `sandbox.py` 中真实构造 `SubjectKey(key_a.subject, key_a.o, {**key_a.components, **key_b.components})` 执行 `decaps` 并送入 `AESGCM.decrypt` 捕获认证失败（`InvalidTag`），证明即使跳过策略检查强拼两把密钥分量，因主体绑定向量 $\mathbf{o}_A \neq \mathbf{o}_B$ 干扰项无法消去，依然无法恢复 DEK，实现零明文泄漏。
   - 前端四场景卡片点击运行后，展开清晰的**验签证据时间线**（策略门限判定 → 属性并集判定 → 格 CP-ABE 解密与 AES-GCM 认证结果 → 审计落库状态）。
2. **小策略矩阵 × 主体密钥联动高亮**：
   - 在访问策略矩阵面板右上角增加「对照已签发密钥（可选）」下拉选择（取自当前 `view.keys`）；选中某把主体私钥后，自动在矩阵表格中**高亮该私钥持有的属性行**，并实时计算和展示是否可重构出目标行向量 `(1, 0, ...)`（直观呈现满足/不满足策略的代数原因）。

#### `/audit-bench`（`AuditBench.vue`）
1. **顶栏与筛选控件统一**：
   - 页面级「访问审计 | 性能实验」与二级「密码微基准 | 智能体端到端」均换用 `/system` 同款圆角胶囊分段控件（`.admin-switch`）；
   - 将原生 `<input type="datetime-local">` 替换为统一的 `el-date-picker`（`type="datetimerange"`，适配浅色与 `html.dark` 暗色主题）。
   - 审计表格将 **「目标资源」**（如 `1号加热炉 · 2026-11-08`、`联锁手册 · 第4节`、`沙箱场景 D`）提升为主列直接可见；展开行使用结构化分段耗时微卡片展示 `存储 / 签发 / ABE算法 / ABE传输 / AES解密` 及 `任务ID / 密钥指纹`。
2. **微基准补齐密钥与密文体积指标 + ECharts 双方案并排对比图**：
   - 在 `benchType === 'micro'` 的测量指标选择器中新增任务书要求的 3 项空间指标：**`公钥大小 (publicKeyBytes)`、`私钥大小 (subjectKeyBytes)`、`密文大小 (ciphertextBytes)`**（数据源 `2026-12-03-microbench.json` 已包含这三项，前端自动按 `B / KB` 格式化）。
   - 用统一的响应式 `ChartCanvas`（ECharts 分组柱状图，自动适配昼夜主题配色）替代原有 9px 简易单列细条：同一实验自变量（如 `n=64/128/256/512` 或 `2/4/8/12/16 个属性`）下将 **格 CP-ABE（RCR）** 与 **双线性对（BSW07）** 并排绘制，并在下方数据表中同时展示 P50、均值、P95（空间指标展示精确字节数与 KB 换算）。

---

## 3. 视觉与质量红线

1. **双主题与字号一致性**：全程复用 `workbench.css` 语义变量，保证浅色与 `html.dark` 暗色模式对比度达标；正文字号 `14px–15px`，辅助标签与表头不低于 `12.5px–13px`，严禁 `10px–11px` 微小字。
2. **全中文业务语义**：所有角色 ID、设备组 ID、设备编码、密码方案名、审计判定码均通过 `displayLabels.ts` / `securityLabels.ts` 映射为规范中文名称。
3. **回归验证标准**：
   - Go：`gofmt -l .` 无输出，`go vet ./...` 与 `go test -count=1 ./...` 全绿（新增人工工单/通报/协查接口单测，覆盖无 `analysis.use` 仅持 `workorder.manage` 的操作员权限边界及委派令牌拒绝用例）。
   - Python：`uv run --directory crypto-service --extra server --extra test pytest -q` 全绿（新增 `sandbox.py` 场景 D 强拼密钥分量认证失败断言）。
   - Agent：`npm run build && npm test` 全绿（新增同会话跨轮次切换 `deviceCode` 与撤权回落单测）。
   - Frontend：`npm run build`（`vue-tsc` + Vite）零报错通过，并在浏览器实测浅色/暗色主题下二级导航折叠、运维协同增查流转、AI 单栏会话切换与跨设备追问、`/security` 四场景与 `/audit-bench` 耗时/体积双引擎对比图。
