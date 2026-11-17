# 对话产品控制验证记录

日期：2026-11-14。目标：当前工业运维平台源文件，前端 5175、Go 数据服务 8092、Pi 服务 8093、PostgreSQL `industrial_thesis`。未修改线上数据库、MQTT、CI/CD 或生产网关；源目录不含 Git 仓库，未提交、推送或发布。

## 交付内容与请求契约

- 前端沿用 Vue / Element Plus、现有平台导航和 Axios 封装。更新登录、导航、首页、数据中心、大屏的产品文案；规范历史助手回复及来源的显示名称。`productText.ts` 只生成展示副本，用户输入及原始采样值保留。
- `AgentWorkbench.vue`、`AgentMessage.vue`、`AgentEvidencePanel.vue` 和 `agent-chat.css` 增强操作层次、边框、阴影与悬停、焦点和按下反馈。新增思考菜单、删除确认、最近删除恢复及 `AgentMemoryPanel.vue`。
- `POST /api/agent/conversations/:id/messages` 接收 `reasoningLevel: low | medium | high`。新增 `DELETE /conversations/:id`、`POST /conversations/:id/restore`、`GET /conversations/deleted` 与 `GET /conversations/:id/memory`。请求继续通过 Vite `/api/agent` 转发到 8093；每次通过 Go 会话识别 owner。生产反向代理未部署验证。
- Pi 服务新增 `model.ts`、`reasoning.ts`、`memory.ts`，调整运行循环、上下文、存储及路由。PG 追加 `deleted_at` 与 `memory` 字段，保留原有记录。会话删除后，其任务、消息流和摘要均不可读取，恢复后保留原记录；删除运行中的会话会停止分析。
- 同一会话超过 6 轮，或超过大小阈值且多于 4 轮时，用模型生成滚动摘要并保留近期 4 轮。摘要与近期内容共同受 16000 字符预算约束，保留可追溯历史引用。摘要失败会产生错误事件并使用有界近期上下文。记忆范围是同账号同会话，尚未提供跨会话长期记忆。

## 已执行的检查

| 检查 | 结果 |
| --- | --- |
| Agent `npm run build` | 通过 |
| Agent `npm test` | 13 / 13 通过，覆盖思考参数、工具冲突、压缩合并、伪造来源拒绝、历史证据和权限等 |
| 前端 `npm run build`（包含 vue-tsc） | 通过 |
| 真实模型三档调用 | low / medium / high 均完成；保存预算 512 / 2048 / 8192，均收到实际思考事件 |
| 跨账号访问 | 管理员访问另一账号的会话、记忆、删除及恢复均为 404；无登录的状态和最近删除请求为 401 |
| 删除恢复 | 删除后会话、任务和 SSE 请求为 404；最近删除可见；恢复后已完成的消息仍为 completed |
| 删除执行中会话 | 关联任务停止；恢复后为 cancelled，不自动重跑 |
| 模型摘要 | 受控的 7 轮历史与真实授权采样证据触发第 8 轮实际模型压缩，保留早期设备关注点、回复要求和来源；覆盖至第 3 轮，保留近期 4 轮 |
| 摘要持久化 | 删除恢复、Pi 服务重启后，摘要文本、覆盖轮次及更新时间均保持一致；新会话不继承其他会话摘要 |
| 显示规范 | 活动页面源码扫描及浏览器可见文案检查通过；数值、设备编码及输入对象不变 |
| 浏览器交互 | 验证实际高档分析、三档菜单、选择持久化、删除确认、最近删除恢复、记忆面板与证据操作 |
| 小屏布局 | 390×844 下输入、发送、强度菜单和记忆入口可操作；默认宽度 855 无横向溢出；已恢复默认视口 |
| 运行状态 | 三个服务由现有 launchd 作业运行，Pi 重启后的 healthz 与历史读取通过 |

摘要集成验证的 7 轮历史为测试夹具，第 8 轮摘要与回复使用真实模型；三档模式另以真实模型逐一验证。测试夹具已返回所属测试账号的最近删除，不用于声称真实工业业务流量。未评测完整跨领域问答、无限长历史分页或跨会话长期记忆。

## 可复核入口

- 页面截图：[agent-product-controls.jpg](../preview/agent-product-controls.jpg)
- 思考与压缩回归：`agent-service/test/product-controls.test.ts`
- 当前功能说明：`agent-service/README.md`
- 百炼参数依据：[深度思考](https://www.alibabacloud.com/help/en/model-studio/deep-thinking)、[兼容接口](https://help.aliyun.com/zh/model-studio/qwen-api-via-openai-chat-completions)。强制取数阶段关闭思考以避免指定工具参数冲突；最终分析使用所选预算。强度控制预算与执行上限，不保证实际耗时每次单调增加。
