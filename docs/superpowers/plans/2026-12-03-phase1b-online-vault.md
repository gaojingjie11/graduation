# Phase 1B 在线密文切片

## 范围与数据流

- 基线提交为 `ccd61ea`。资产范围是 RHF-01 的 2026-11-08 UTC+8 单日采样。手册范围是 `furnace-flue-interlock` 的 5 个章节。
- Go 为每个块生成随机 DEK，调用密码服务用格 CP-ABE 加密 DEK，再通过 AES-256-GCM 加密数据。MongoDB 存时序密文和手册信封，MinIO 存章节密文体。原 Markdown 用作入库输入和离线回归语料。
- 在线人类历史与 Agent MCP 历史、诊断入口都从该信封读取保护日。Go 启动时排除该日的内存回放。告警摘要保留事件元数据，省略其中重复的受保护采样值。授权用户可从同一密文趋势获取该时刻的读数。
- L2 手册由 Go 按设备及主题索引检索。普通章节要求涉及的每台设备具备 L2 授权。数值章节还要求每台涉事设备具备采样权。MCP 运维工具从 Go 取得这些章节，BM25 继续检索其余手册。
- Go 从当前授权快照生成完整的主体能力集。同一参数、账号、智能体角色与权限版本对应一把属性私钥。签发进程持有主陷门，预签发或首次缺钥时通过独立接口签发。解密进程读取公参和已签发私钥文件，以 `keyId` 复用同一把私钥。两进程共享私有存储目录，按进程职责分离主陷门的使用。

## 在线接口与权限

| 路径 | 认证与输入 | 输出 |
| --- | --- | --- |
| `GET /api/thesis/devices/:code/history` | 人类 JWT，RFC3339 起止时间 | 采样数组，保护日由密文仓提供 |
| `GET /api/thesis/agent/devices/:code/history` | data 角色的限时委派凭据，同上 | 同上 |
| `GET /api/thesis/agent/diagnose/:code` | data 角色的限时委派凭据，设备、指标和时间窗 | 定性诊断。保护日没有原始采样授权时拒绝 |
| `GET /api/thesis/knowledge/search` | 人类 JWT，`devices` 与 `focus` | 授权章节和锁定计数 |
| `GET /api/thesis/agent/knowledge/search` | maintenance 角色的限时委派凭据，同上 | 同上 |
| `POST /crypto/extract`（8095） | Go 内部凭据、参数 ID、主体标识、当前权限版本、属性集合 | 既有或新签发的 `keyId`、私钥原始体积、主体向量摘要、签发耗时 |
| `POST /crypto/decaps`（8094） | Go 内部凭据和权限版本头，请求为 `paramsId`、`keyId`、`payload` | DEK 与算法耗时，仅回送 Go |

`DENY_POLICY` 返回 403，`DENY_GCM_AUTH` 返回 502，依赖不可用时返回 503。PostgreSQL v5 的 `abe_subject_keys` 保留签发元数据，审计记录关联 `keyId`、权限版本和独立签发耗时。Go 在审计提交前复核权限版本，版本已变化则拒绝返回本次读出的明文。解密服务还拒绝低于已处理版本的凭据，并将最高已处理版本持久化。该机制覆盖在线撤权。旧私钥与历史密文副本的离线可解性仍由轮换策略控制。

Go 分别记录 MongoDB/MinIO I/O、签发 RPC、ABE 解密算法、解密 RPC 剩余时间与 AES-GCM 解密。Agent 通过 MCP 元数据收到计时，签发使用 `keyIssueMs`，`abeDecMs` 是解密算法与解密 RPC 剩余时间之和。迁移前的审计行权限版本为空，仍保留旧计时口径，可据此排除。

## 本机运行与复验

- MongoDB `industrial-thesis-mongo` 和 MinIO `industrial-thesis-minio` 运行在 Apple `container`，各自使用独立命名卷，宿主机端口为 127.0.0.1:27017 和 127.0.0.1:9000。
- FastAPI 使用 `rcr.signing:app`（`local.industrial-thesis.crypto-signing`，127.0.0.1:8095）签发属性私钥，并先于 `rcr.online:app`（`local.industrial-thesis.crypto`，127.0.0.1:8094）启动以发布公参。两者使用 `crypto-service[server]` 依赖组。解密和签发分别使用独立的内部认证凭据。本地连接配置、内部认证与当局文件位于仓库外的 `THESIS_VAULT_STATE`，默认路径为 `~/.local/state/industrial-thesis/phase1b`。
- 首次入库可在 `backend` 执行 `go run . -seed-phase1b ../agent-service/knowledge/03-l2-furnace-flue-interlock.md`。已有同一参数和策略的信封由数据库保留。启动后通过常规网页和 Agent 路径读取。
- 核对授权账号能恢复 288 点。欠权账号查询同一日期会在验收审计中留下 `DENY_POLICY`。核对 L2 无采样权限的账号能查询普通规程，数值章节不返回。分别验证密文篡改、密文服务与存储不可用。线上验证账号和会话可清理，诊断审计记录保留用于复验。

## 密钥复用回归

- 在 `crypto-service` 执行 `uv run --extra server --extra test pytest -q`，验证重复签发复用、不同权限版本使用不同主体私钥、解密进程不加载主陷门、重启后拒绝旧版本、同一信封在撤权后不返回 DEK。
- 以同一账号连续调用保护日历史接口。首个请求应有 `keyIssueMs > 0`，其余请求的签发耗时为零，PG 审计关联同一 `keyId`。已有钥的主体在签发进程停止时仍可解密。
- 执行一轮新的 Agent 时序查询，核对冷读与复用读的 `abeDecMs`、`keyIssueMs` 分项，并在 PG 按权限版本比较。Phase 2 对照实验应在两种算法上分别报告首次签发和复用私钥时的解密。
