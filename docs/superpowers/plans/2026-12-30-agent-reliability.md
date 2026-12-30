# 热轧智维助手可靠性实施计划

**目标**　在现有 TypeScript、PostgreSQL、Go 与 Vue 系统中按风险分阶段上线。用已获授权的会话回答，任务以数据库为准，专业委派由主控限额，未验证文本不作为工业事实。

## 1 语义入口

- [x] 在 agent-service/test/intent-policy.test.ts 写入独立帮助、否定、历史和复合问句。运行 node --import tsx --test test/intent-policy.test.ts 验证漏识别。
- [x] 修改 src/assistant-help.ts、semantic-routing.ts、turn-plan.ts。帮助必须命中 conversation.capabilities，失败不提升工具权限。回放 40 个固定样例和 5 个模拟请求。

## 2 多智能体调度

- [x] 在 src/scheduler.ts 和 src/runtime.ts 统一预算、停止条件、步骤状态与错误收尾。用 test/scheduler.test.ts 和原有 sampling-flow 验证无进展、失败委派、补查和恢复。
- [x] 记录每次模型请求用途，保留来源编号和已核验部分。npm test 校验现有故障及权限用例。

## 3 流式交付

- [x] src/task-stream.ts 实现带首尾快照的增量协议。src/server.ts 在校验权限后订阅，断流恢复以新快照为准。保留旧客户端协议。
- [x] frontend/src/api/thesis/agent.ts 及 AgentWorkbench.vue 处理分块、取消、重发、撤权和重连。运行前端 npm run build，并用模拟上游、隔离 PG 和真实 Agent HTTP 请求核对状态。

## 4 持久化和操作

- [x] agent-service/src/store.ts 增量添加请求号、租约、任务代次。锁定会话后先去重，提交后才返回 202。测试不同账号、不同参数、重复提交。
- [x] backend/service/thesis/actions.go 和 router/thesis 下检查业务操作号、授权、代次、提案交付和事务回执。隔离库执行重复确认与拒绝测试，运行 go test ./... 和 go build ./...。

## 5 进程恢复

- [x] 用两个独立服务连接同一隔离库，复现租约丢失、取消、过期提交、授权恢复及旧进程写入。运行 THESIS_TEST_AGENT_CHECKPOINT_PG 指向临时库的 npm test。
- [x] 运行 npm run build 与 npm run eval:agent -- --repeats 3。记录可重复验证的结果、上线顺序、数据库兼容和仍需独立主机演练的边界。禁止向正在运行的旧服务热接入新版任务持有者。

本地验收结果与部署边界见[分阶段验收记录](../../verification/2026-12-30-agent-reliability.md)。
