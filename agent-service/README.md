# 工业 Pi Agent 服务

复用 Pi Agent Core 与 Pi AI 0.87.1。主控负责调度、汇总证据和生成业务提案。数据专家通过独立的 stdio MCP 子进程执行确定性计算，运维专家调用独立 MCP 获取规程后由模型组织核查步骤。网关按账号、任务和角色签发短期凭证，并在每次工具请求时重新核对设备范围。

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

`local.json`、`models.local.yaml` 已加入 Git 忽略。本机文件权限为 0600。Go 与 Node 默认通过 `~/.local/state/industrial-thesis/delegation.key` 共享委派签名密钥，也可同时配置 `THESIS_DELEGATION_KEY_FILE` 或 `THESIS_DELEGATION_KEY`。登录会话使用单独的 `~/.local/state/industrial-thesis/session.key`（可通过 `THESIS_SESSION_KEY_FILE` 指定路径）。首次升级后需重新登录，后续重启沿用该密钥。每个任务和角色按需换取最长 120 秒的委派凭证，续签受当前授权和原任务截止时间约束。MCP 子进程仅收到本角色的限时委派凭证。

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
| GET | `/api/agent/conversations/:id/memory` | 读取本会话最近五轮工作记忆及早期归档索引、摘要和来源 |
| GET | `/api/agent/tasks/:id/stream` | Bearer 鉴权 SSE，传递 `snapshot` 任务快照及 `draft` 文本 |

未登录为 401，指定未授权设备为 403，其他账号任务为 404，并发上限为 429，工业后端或任务数据库不可用为 503。模型在后台失败时，任务状态为 `failed` 并保存错误。

会话按账号及权限范围隔离。同一会话已有运行任务时，新消息返回 409。数据库事务锁定会话，确保轮次唯一及上下文顺序。保留的旧会话仅供符合当前权限的账号查看，继续分析需开启新会话。`/tasks` 创建接口每次创建一个独立会话。

SSE 使用带 Authorization 的 fetch 流，避免把登录凭证放进 URL。连接初始发送完整快照，此后发送执行事件快照及逐步更新的回复草稿，终态关闭流；前端断线后自动重连，离开页面不取消后台分析。取消仍通过 POST 接口。服务重启后可恢复查看历史，运行中的任务标记为中断，不自动重复执行。

会话工作记忆按账号、会话和权限指纹隔离。每轮默认携带最近五轮已完成问答与精简证据，字符预算约 10,000。早期轮次在累计四个未汇总记录时更新滚动摘要。主控默认只收到归档目录提示，在回溯或总结时通过 `recall_memory` 按轮次或关键词查阅。完整原始记录保存在 PostgreSQL，记忆接口返回工作记忆和归档分区。

历史引用采用 `H1E2`（第 1 轮的 E2），本轮引用采用 `E2`，前端可跳转到对应轮次。历史采样序列不重复发送给模型，本轮仍重新核对当前设备权限。软删除后，会话、任务、消息流及记忆均不可读取，恢复后原记录与摘要保留；服务重启不会丢失已保存的摘要。

任务保存在 PG `agent_tasks`。服务重启会将遗留的运行中任务标为 `interrupted`。使用 PG advisory lock 避免两个进程同时接管任务库。每账号最多两个运行任务，服务总计三个，每任务最多两次专业委派。三档的思考预算为 512／2048／8192 token，工业工具上限 12／24／36 次，时限 120／180／300 秒。思考强度真实传递为百炼 `enable_thinking` / `thinking_budget`，必要取数阶段关闭思考并指定工具，避免混合模型强制工具参数冲突。只展示思考状态，不保存或展示隐藏推理原文；强度影响预算，不保证每次请求耗时单调增加。前端按账号保存档位偏好，每轮任务保存实际选择与思考事件标志。

## 工具与知识

- 主控通过 `get_catalog` 读取授权设备和指标目录，通过 `consult_data` 与 `consult_maintenance` 委派任务。 `propose_navigation` 生成工作台联动卡，`query_platform_records` 查询业务记录，`propose_action` 写入待确认提案。
- 数据专家可查询告警、历史指标、设备巡检和时滞相关。拥有采样权限时可返回统计、越限区间和抽样趋势，否则由网关提供定性诊断。
- 运维专家根据当前设备的 L1–L3 权限，从六份 Markdown 指引中使用 BM25 检索章节，返回依据与受限状态。回放数值章节还要求该章节所涉设备的采样权限。现场配方的实际设定值需从受控工艺文件取得。

模型输出核对证据编号及相关系数。对明确的历史请求，证据规则要求先获取设备目录，再由数据专家取得对应的历史证据。

工单、告警研判、通报和协查申请使用现有 PostgreSQL。用户在对话卡片确认后执行，协查申请由管理员单独审批并生效。设备采样来自 Go 回放。格 CP-ABE 加密属于下一阶段。

## 验证

```sh
npm run build
npm test
```

单元测试覆盖采样统计、准确越限时间、设备权限、知识来源与无证据统计回归。端到端验证还需运行本机 Go、PG 和真实模型。依赖固定在 package-lock.json，运行时依赖可使用 `npm audit --omit=dev` 核查。

### 固定业务题与故障验收

```sh
npm run eval:agent -- --repeats 10 --out /tmp/industrial-agent-evaluation.json
```

固定题覆盖单机越限、模型选工具、双机相关性和越限顺序、定性权限、未授权设备、错误引用或相关系数修复，以及原会话追问。故障用例分别模拟上游收到请求后没有首包、生成中断和运行中撤权，各执行一次。验收会逐项核对终态、工具统计真值、答案、引用、脱敏边界、实际工具请求和切换次数。

命令在环回地址启动脚本化模型与工业网关，运行真实的 Pi Agent、MCP 子进程、统计工具和备用切换逻辑。测试凭据和任务状态仅供本次运行使用。JSON 保留逐条结果及分场景 P50/P95。首段草稿耗时从 Agent 开始执行计到首次有可见文本，最终内容以验收断言为准。真实模型质量、线上时延和密文读取时延需在对应环境单独测量。

`--repeats` 仅重复正常业务题。选择新的输出文件可保存不同批次。任一断言失败时命令返回非零退出码，报告仍保留全部结果。
