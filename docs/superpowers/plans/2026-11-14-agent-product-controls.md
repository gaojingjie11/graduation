# Agent Product Controls Implementation Plan

> **For agentic workers:** Execute inline in the authorized local project. Do not commit or deploy this source snapshot.

**Goal:** 清理前端非正式产品文案，强化操作辨识，提供真实思考强度、可恢复会话删除与按会话保存的摘要压缩。

**Architecture:** 复用现有 Vue/Element Plus/Pi/PG。思考档位写入任务并控制百炼 enable_thinking/thinking_budget；必要取数阶段禁用思考并强制工具，避免模型接口参数冲突。会话软删除、恢复、摘要均与 owner 绑定，任务访问同时检查所属会话状态。

**Tech Stack:** TypeScript、Pi 0.87.1、PostgreSQL、Vue、Element Plus。

### 1. 后端控制

- [x] 新增 `agent-service/src/reasoning.ts`：`ReasoningLevel = 'low' | 'medium' | 'high'`，预算分别 512/2048/8192，超时分别 120/180/300 秒。构造实际百炼请求参数，强制工具时 enable_thinking=false。
- [x] 调整 `model.ts` 和 `runtime.ts`：共用模型构建；持久化选择、思考是否实际启用和上下文元信息，显示执行状态而不输出原始隐藏推理。
- [x] 在 `store.ts` 添加 deleted_at 和 memory JSONB，所有会话/任务查询按 owner 和删除状态过滤。实现 DELETE 会话、POST restore、GET 最近删除和 GET memory。删除先标记并停止关联任务；恢复保留消息与证据。

### 2. 记忆压缩

- [x] 新增 `memory.ts`：保留近期 4 轮，超过 6 轮或上下文预算时，把更早已完成轮次和原摘要交给模型生成有来源编号的滚动摘要；保存 throughTurn、summary、evidence、updatedAt。
- [x] 更新 `context.ts`：旧摘要与近期原文共同进入 16000 字符预算，历史采样序列剥离、证据编号保留。只使用当前会话的记忆。摘要失败显式记录事件并继续使用有界近期上下文，不写入假摘要。
- [x] 测试新旧记忆合并、触发阈值、遗漏与伪造引用、模式参数，以及软删除后的任务访问边界。

### 3. 前端交互

- [x] 清理登录、导航、首页、数据中心、大屏及 Agent 页中的非正式产品文案。动态来源与历史助手回复在展示层规范名称，保留原始数据和用户输入。
- [x] 改造会话列表、消息卡片、证据按钮和输入区，使用可见边框、层次阴影、悬停/焦点/按下反馈。保留原平台布局和响应式规则。
- [x] 添加三档思考选择、删除按钮、最近删除恢复和会话记忆面板；选择传给真实 API，每轮显示实际档位，重载后恢复。

### 4. 验证

- [x] Agent `npm run build`、`npm test`；前端 `npm run build`。真实模型核验三档参数和推理回包元信息。
- [x] 真实 PG/API 验证账号隔离、软删除/恢复、删除执行中的任务、摘要压缩与重启恢复。只使用本地工业库，不改 Go 数据接口、生产配置或 MQTT。
- [x] 浏览器验证明显可点击性、三档选择、删除恢复、记忆状态及移动布局，保存截图；使用已有 launchd 后台任务重启服务并确认登录。

官方参数依据：https://www.alibabacloud.com/help/en/model-studio/deep-thinking 和 https://help.aliyun.com/zh/model-studio/qwen-api-via-openai-chat-completions 。qwen-flash 支持 thinking_budget；思考模式不支持强制指定工具，因此取数与最终思考分阶段控制。

验证结果见 `docs/verification/2026-11-14-agent-product-controls.md`；三档真实模型、账号拒绝路径、删除恢复、真实摘要、服务重启持久化、浏览器与小屏检查均完成。
