# 工业 Pi Agent 服务

复用 Pi Agent Core 与 Pi AI 0.87.1。主控模型动态调用工业工具，并可委派独立的运维知识分析 Agent。所有工业工具通过 stdio MCP 子进程执行，调用使用创建任务时的当前平台账号会话。

前端现为连续对话工作台：可新建及切换会话、继续追问、停止生成，选择低／中／高思考强度，删除及恢复会话，查看会话记忆。点击证据编号打开来源、执行过程和采样趋势。浅色玻璃面板沿用现有平台导航，卡片与操作按钮增加边框、阴影和交互反馈，动效支持系统减少动态效果设置。

## 启动

先启动本机 PostgreSQL、Go 工业后端。随后在本目录执行。

```sh
npm ci --ignore-scripts
npm run build
npm start
```

服务监听 `127.0.0.1:8093`，前端 Vite 将 `/api/agent` 转发至此。开发模式使用 `npm run dev`。仅有本机开发代理，生产网关接入需在部署时配置。

## 本地配置

`config/local.json` 参考 `config/example.json`。`postgresConfigPath` 读取既有 Go 后端的本机 PG 连接，目标库固定为 `industrial_thesis`。`modelConfigPath` 读取独立的模型私有配置，格式见 `config/models.example.yaml`。也可使用 `oncallConfigPath` 读取原 OnCall YAML 的 `ds_think_chat_model` 和 `ds_quick_chat_model`。

当前使用用户提供的百炼北京地域密钥，主控与专业 Agent 均为 `qwen-flash`。原 OnCall MiMo 凭证返回 401，`qwen-plus` 返回免费额度耗尽，切换后的 `qwen-flash` 已通过真实调用验证。实际计费及剩余额度以百炼账户设置为准。

`local.json`、`models.local.yaml` 已加入 Git 忽略。本机文件权限为 0600。模型密钥仅在运行进程中使用，Bearer 会话通过 MCP 子进程环境传递，工具输入、任务表与模型上下文均不包含该会话凭证。

## API

成功响应沿用 `code`、`message`、`data`。业务请求需 `Authorization: Bearer <平台会话>`。Go `/session` 返回 `username`、`role`、`name`，Agent 服务据此隔离任务所有者。

| 方法 | 路径 | 行为 |
| --- | --- | --- |
| GET | `/api/agent/status` | 运行组件及模型配置 |
| GET | `/api/agent/tasks` | 当前账号最近 30 条任务 |
| POST | `/api/agent/tasks` | 输入 `prompt` 和可选 `deviceCode`，202 返回新任务 |
| GET | `/api/agent/tasks/:id` | 读取本账号任务、进度、证据和最终结果 |
| POST | `/api/agent/tasks/:id/cancel` | 取消仍在运行的任务 |
| GET / POST | `/api/agent/conversations` | 列出本账号最近 100 个会话 / 以可选 `deviceCode` 创建会话 |
| GET | `/api/agent/conversations/:id` | 读取本账号会话及各轮问题、结果和证据数量 |
| POST | `/api/agent/conversations/:id/messages` | 输入 `prompt` 和 `reasoningLevel`（low/medium/high，默认 medium），202 返回新一轮任务 |
| DELETE | `/api/agent/conversations/:id` | 软删除本账号会话，并停止其运行中的分析 |
| GET | `/api/agent/conversations/deleted` | 读取本账号最近删除的会话 |
| POST | `/api/agent/conversations/:id/restore` | 恢复本账号已删除会话 |
| GET | `/api/agent/conversations/:id/memory` | 读取本会话已保存的滚动摘要及来源 |
| GET | `/api/agent/tasks/:id/stream` | Bearer 鉴权 SSE，传递 `snapshot` 任务快照及 `draft` 文本 |

未登录为 401，指定未授权设备为 403，其他账号任务为 404，并发上限为 429，工业后端或任务数据库不可用为 503。模型在后台失败时，任务状态为 `failed` 并保存错误。

会话同样按账号隔离；同一会话已有运行任务时，新消息返回 409。数据库事务锁定会话，确保轮次唯一及上下文顺序。旧 `/tasks` 创建接口保留，每次创建一个独立会话。旧任务会在事务迁移中各自关联到一个会话，任务 ID 和内容保留。

SSE 使用带 Authorization 的 fetch 流，避免把登录凭证放进 URL。连接初始发送完整快照，此后发送执行事件快照及逐步更新的回复草稿，终态关闭流；前端断线后自动重连，离开页面不取消后台分析。取消仍通过 POST 接口。服务重启后可恢复查看历史，运行中的任务标记为中断，不自动重复执行。

上下文在同账号、同会话内延续。超过 6 轮成功记录，或超过 24000 字符且多于 4 轮时，调用模型合并旧摘要与早期记录，保留近期 4 轮原文。摘要最多 4000 字符，保存至 `agent_conversations.memory`，包含设备、时间、用户要求、关键发现、待办及核验过的来源编号。摘要与近期上下文合计最多 16000 字符；失败时记录错误事件并回退到有界近期上下文，不保存虚构摘要。完整消息仍保存在 PG，跨会话不自动共享记忆。会话详情目前一次读取全部轮次。

历史引用采用 `H1E2`（第 1 轮的 E2），本轮引用采用 `E2`，前端可跳转到对应轮次。历史采样序列不重复发送给模型，本轮仍重新核对当前设备权限。软删除后，会话、任务、消息流及记忆均不可读取，恢复后原记录与摘要保留；服务重启不会丢失已保存的摘要。

任务保存在 PG `agent_tasks`。服务重启会将遗留的运行中任务标为 `interrupted`。使用 PG advisory lock 避免两个进程同时接管任务库。每账号最多两个运行任务，服务总计三个，每任务最多两次专业委派。三档的思考预算为 512／2048／8192 token，工业工具上限 12／24／36 次，时限 120／180／300 秒。思考强度真实传递为百炼 `enable_thinking` / `thinking_budget`，必要取数阶段关闭思考并指定工具，避免混合模型强制工具参数冲突。只展示思考状态，不保存或展示隐藏推理原文；强度影响预算，不保证每次请求耗时单调增加。前端按账号保存档位偏好，每轮任务保存实际选择与思考事件标志。

## 工具与知识

- `get_overview` 取得授权设备、指标、采样时间窗口与告警。
- `query_alarms` 查询授权告警。
- `query_metric_history` 返回完整序列统计、首次越限和最多约 60 个抽样绘图点，注明原始点数。
- `compare_metrics` 依据相同时间戳计算相关系数，返回各指标的原始统计。
- `search_knowledge` 检索 `knowledge/*.md` 中的章节。当前采用本地关键词检索，来源为项目演示指引，返回文档与章节编号。
- `consult_maintenance` 在取得采样证据后委派专业 Agent，专业 Agent 可检索知识并返回分析及补查需求。

最终结果检查引用编号和数值相关系数，未通过时由主控补查或修正。该检查覆盖引用与相关系数，其他分析结论仍需结合原始证据审阅。

`evidence-policy.ts` 对明确的历史指标请求设置最低取数要求：先读取授权总览，再取得所请求指标的历史数据；趋势类回复不能只依据一个采样点。应用通过兼容接口的 `tool_choice` 约束必要的工具类型，Pi 继续负责参数生成与执行循环。单点趋势查询会被提示扩大窗口，具体起止时间保留在证据中。只有文本最终回复接受结果核验，工具调用中间轮次不会被误判为缺少引用。当前规则覆盖已列出的工业指标及常见中文请求，仍需逐步扩充真实问题评测，不能替代完整的语义与诊断正确性检验。

独立 MCP 调用可执行 `npm run mcp`，环境变量 `INDUSTRIAL_SESSION_TOKEN` 需为含 `Bearer ` 前缀的平台会话。MCP 工具与平台分析共用工具定义与访问校验。

设备数据仍由 Go 本地回放提供。当前支持查询与知识分析，ABE 密码模块、Mongo 日志接入、厂商手册向量化和工单写操作属于后续开发范围。

## 验证

```sh
npm run build
npm test
```

单元测试覆盖采样统计、准确越限时间、设备权限、知识来源与无证据统计回归。端到端验证还需运行本机 Go、PG 和真实模型。依赖固定在 package-lock.json，运行时依赖可使用 `npm audit --omit=dev` 核查。
