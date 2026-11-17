# Agent Conversations Implementation Plan

> **For agentic workers:** Execute this plan task by task in the current session. User has authorized implementation; do not commit or deploy this local source snapshot.

**Goal:** 将独立分析任务升级为可追问、可恢复、可查看证据的工业会话工作台。

**Architecture:** PG 会话表关联既有任务，每条任务保存一轮消息。Pi 使用有预算的会话上下文，HTTP 服务提供会话接口与鉴权 SSE；Vue 复用现有请求、Element Plus 与图表封装。

**Tech Stack:** TypeScript、Pi 0.87.1、PostgreSQL、Vue 3、Element Plus、ECharts。

---

### 1. 会话与上下文

- [x] 修改 `agent-service/src/store.ts`：增加 Conversation 和 conversationId/turn，添加本地会话表及事务迁移，旧任务原样关联至独立会话。按 owner 查询，创建消息时锁定会话行，拒绝未结束的上一轮。
- [x] 新增 `agent-service/src/context.ts`：实现 `conversationContext(history)`，最多 6 轮、共 16000 字符，保留设备、结果与统计证据并转换为 H<轮次>E<编号>；不保留密钥或完整采样序列。针对截断、失败任务、历史证据边界增加测试。
- [x] 修改 `agent-service/src/runtime.ts`：向本轮主控注入上下文，区分历史事实与新请求，核验本轮及历史引用编号，暴露事件和草稿回调。

### 2. 会话接口与流

- [x] 修改 `agent-service/src/server.ts`：实现会话列表、创建、详情与消息提交，保留旧任务 API；每会话最多一个运行任务，使用数据库事务保证并发。SSE 输出 `snapshot` 和 `draft`，终态关闭连接，心跳与连接关闭清理。
- [x] 修改 `frontend/src/api/thesis/agent.ts`：补充会话 DTO 和 API，`streamAgentTask(id, signal, onEvent)` 使用 fetch Bearer，处理拆包、CRLF、错误响应与结束，保持 401 清理流程。

### 3. 会话页面

- [x] 重构 `frontend/src/view/thesis/AgentWorkbench.vue`：连续消息、可收起历史、快捷问题、固定底部输入、停止生成与追问；路由 query 保留会话，切换时终止旧流，历史只读取当前账号。
- [x] 新增 `AgentEvidencePanel.vue`：Element Plus 抽屉展示当前轮证据、执行过程与采样图，按引用切换原轮证据。只用工具返回的采样点绘图，标注抽样数量。
- [x] 新增 `agent-chat.css`：玻璃面板、响应式布局和有限动效，遵循 reduced-motion，正文有足够对比度，移动端历史收为浮层。

### 4. 验证与交付

- [x] 执行 `npm test` 和 `npm run build`（Agent），执行 `npm run build`（前端，包含类型检查）。
- [x] 重启 Agent 服务，验证旧任务迁移、真实两轮追问、会话隔离、409 并发、取消、SSE 断线与重新获取、PG 持久化。
- [x] 浏览器检查桌面和移动、流式回复、来源抽屉与趋势图，保存截图；更新服务说明及本文件验证记录。本次不改 Go 行为、生产配置或 CI/CD。


### 验证记录（2026-11-14）

- Agent `npm run build` 与 10 项 `npm test` 通过；前端 `npm run build` 完成 Vue 类型检查和 Vite 构建。此次没有改动 Go 业务代码。
- 旧任务事务迁移为独立会话，原任务 ID、结果、事件及证据保留。Pi 多次重启后仍能读取旧记录及新会话，历史总结可直接引用原证据。
- 真实百炼 qwen-flash 联调覆盖：第一轮炉温首次越限；追问“刚才那台设备”定位 RHF-01 并查询烟道静压；当前引用 E2 和历史引用 H1E1 均可打开原轮证据。首次联调完整窗口有 2016 个压力样本；最终趋势回归查询 2026-11-08 14:30–15:10 的 9 个压力样本，范围 -14.2–-14 Pa，最终任务 completed。
- 真实鉴权校验：未登录 401，viewer 请求 RHF-01 为 403，跨账号会话/消息/SSE 为 404，空输入 400，无效 UUID 404。同会话并发 409；viewer 两个并行任务被接受，第三个返回 429，两个任务均成功取消。
- SSE 已验证文本草稿、事件快照、断开后重新连接且后台继续运行、终态快照后关闭。初次真实会话首轮收到 7 个快照和 21 个草稿事件。
- 浏览器验证默认尺寸、1265×900 桌面和 390×844 手机；页面宽高无溢出，手机会话栏可开合，隐藏历史栏不可聚焦。已验证新建会话、连续发送、刷新恢复、重新提问、跨轮引用、抽屉及图表。默认视口已恢复。
- 页面预览：`docs/preview/agent-chat-welcome.jpg`、`docs/preview/agent-chat-evidence.jpg`。最后的会话标题同步小修复通过类型检查和构建，未另做一轮浏览器检查。

### 改动与边界

后端改动集中在 Agent 服务的 `store.ts`、`context.ts`、`evidence-policy.ts`、`runtime.ts` 和 `server.ts`；前端改动为会话 API、`AgentWorkbench.vue`、`AgentMessage.vue`、`AgentEvidencePanel.vue`、`agent-chat.css`，以及导航容器的 Agent 页面尺寸。前端 `/api/agent` 仍经本机 Vite 转发至 8093，再由 MCP 使用当前登录身份调用 8092 的 Go 数据接口。运行使用本地 PG `industrial_thesis`。

联调修复了历史总结被强制重复查询、总览末值被当成历史采样、单点被用于变化分析，以及兼容接口把工具调用轮次标记为 stop 导致提前执行最终引用核验的问题。联调产生的失败任务保留为历史记录，新一轮结果可分别核查；未改写过去的模型输出。

模型仍可能给出未经正式手册支撑的经验区间或工艺判断，引用/样本数核验并不等于全文事实校验。当前为关键词演示知识，设备数据为历史回放；尚无正式手册向量库、ABE、设备控制或工单写入。上下文最多为近期 6 轮且受 16000 字符预算约束，完整历史保存在 PG；当前详情一次加载全部轮次，大型长期会话仍需分页与性能评测。

工作目录为无 Git 元数据的本地源码快照，本次未提交、推送或部署；生产网关、CI/CD 和真实设备环境未验证。前端原有依赖审计遗留项见前一阶段记录，本次未扩大依赖升级范围。
