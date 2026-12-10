# 钢铁厂智能运维平台

基于锐通前端 Vue 3、Element Plus 和 ECharts，以及后端 Gin 工程改造的毕设本地版。前端沿用锐通源码的居中登录、左侧设备树、顶部页签、设备查询和历史记录表。演示范围覆盖热轧一线的板坯加热、烟气系统、轧制输送和层流冷却。

运行总览使用按授权设备绘制的 Three.js 产线。点击设备或定位告警后，可沿采样时间轴查看当时的读数，带着设备、指标和时段打开数据中心或 AI 草稿。三维模型按工艺编排，浏览器缺少 WebGL 时自动切换到工艺流图。

工作台右上角的「可视化大屏」进入独立的 `/visualization` 页面。页面沿用原 Web 的独立可视化入口与实验室可视化项目的中心工艺图、两侧设备及指标面板，提供工段筛选、设备联动、指标切换、24 小时 / 3 天 / 7 天趋势、告警详情跳转和浏览器全屏。大屏与工作台共用当前登录权限。

## 本地启动

本机 PostgreSQL 由 Apple container 管理，使用现有的 `superbiz-postgres` 容器，工业平台的独立数据库为 `industrial_thesis`。登录会话使用独立的 Redis 容器，端口只绑定本机回环地址。

```sh
/Users/gao/.local/bin/container system start
/Users/gao/.local/bin/container start superbiz-postgres
/Users/gao/.local/bin/container exec superbiz-postgres pg_isready -d industrial_thesis
/Users/gao/.local/bin/container start industrial-thesis-redis
/Users/gao/.local/bin/container start industrial-thesis-cache
cd backend
go run .
```

首次创建 Redis 容器时执行以下命令。后续直接启动已有容器即可。

```sh
/Users/gao/.local/bin/container volume create industrial-thesis-redis-data
/Users/gao/.local/bin/container run -d --name industrial-thesis-redis --cpus 1 --memory 256M \
  -p 127.0.0.1:6382:6379 -v industrial-thesis-redis-data:/data redis:7.4-alpine \
  redis-server --appendonly yes
```

后端默认使用 `127.0.0.1:6382`，可通过 `THESIS_REDIS_ADDR` 和 `THESIS_REDIS_PASSWORD` 指定连接。Redis 只保存会话 ID，每账号保留最近三次登录。JWT 有效期为 8 小时，第四次登录会撤销最早的会话，退出登录会单独撤销本次会话。首次升级到此版本后，已有浏览器会话需要重新登录。

后端读取 `backend/config/accounts.local.yaml` 中的 PostgreSQL 连接。该本机文件权限为 0600，已加入 Git 忽略。更换本机数据库时可参考 `backend/config/accounts.example.yaml`。

Go 后端启动时在原库内以事务升级结构。版本 3 增加工单、告警研判、交接班通报、协查申请和 AI 动作提案五张表，扩展运维权限目录。Agent 服务随后在同一库中补齐提案与任务的关联约束。

```sh
cd frontend
npm ci --legacy-peer-deps
npm run dev
```

浏览器访问 [本地工作台](http://127.0.0.1:5175/)。指定的 `admin` 账号已写入 PG 的 `users` 表，密码使用 bcrypt 哈希存储。管理员和运维员可查看 10 台设备，巡检员 `viewer` 只可查看 2 号步进梁加热炉。账号和未到期的登录会话跨后端重启保留。

`THESIS_ADMIN_PASSWORD`、`THESIS_OPERATOR_PASSWORD` 和 `THESIS_VIEWER_PASSWORD` 只用于首次插入缺失账号。已有账号的密码由数据库保存，正常启动无需设置这些变量，初始化操作采用 `ON CONFLICT DO NOTHING`。

### 最新采样和近期回放

设备台账和近期回放使用独立的 Redis 读缓存。首次创建时执行：

```sh
/Users/gao/.local/bin/container run -d --name industrial-thesis-cache --cpus 1 --memory 256M \
  -p 127.0.0.1:6383:6379 redis:7.4-alpine redis-server --save '' --appendonly no --maxmemory 48mb --maxmemory-policy allkeys-lru
```

新采样写入 MongoDB 后，更新 `live_telemetry_latest` 的加密快照和 Redis。首次读取近期采样仍通过原有权限、格 CP-ABE 解封与审计。Redis 里的近期结果由服务端再次封存，与账号、权限版本、设备和时段绑定。读缓存不可用时，台账只取最新密文快照，回放按最近 24 小时从原密文读取。趋势页仅在选中设备后请求历史。

### 告警邮件

在后端运行环境中配置 `THESIS_SMTP_ADDR`（主机和端口）、`THESIS_SMTP_FROM`（发件地址），以及邮箱服务所需的 `THESIS_SMTP_USERNAME` 与 `THESIS_SMTP_PASSWORD`。也可将同样的配置放在仓库外的 `~/.local/state/industrial-thesis/smtp.json`，文件权限设为 `0600`，JSON 字段为 `addr`、`from`、`username` 和 `password`。可以用 `THESIS_SMTP_CONFIG_FILE` 指定其他路径。端口 465 使用隐式 TLS，其他端口要求 STARTTLS。邮件默认链接到本机工作台 `http://127.0.0.1:5175`。远程部署时使用 `THESIS_MAIL_LINK_BASE` 设置收件人可访问的平台地址。告警邮件会打开对应告警详情。

个人中心用六位数字验证码验证邮箱后开启通知，可随时暂停或解绑。验证码有效期 10 分钟，连续 5 次验证失败后，须等本次验证码过期再重发。后台对新入库的模拟告警按设备检查告警权限，向已开启接收的账号异步发送，并在发送前复核权限和邮箱。SMTP 未配置时，个人中心会显示服务未启用。

### 当前后台运行方式

本机可通过 `launchctl submit` 独立运行 Go、Agent、前端和密码服务，任务标签分别为 `local.industrial-thesis.backend`、`local.industrial-thesis.agent`、`local.industrial-thesis.frontend` 和 `local.industrial-thesis.crypto`。密码服务还包含单独的签发进程 `local.industrial-thesis.crypto-signing`。可用 `launchctl list` 查看状态，日志位于 `/Users/gao/Library/Logs/industrial-thesis/`。后端运行本机编译产物 `/Users/gao/Library/Caches/industrial-thesis/industrial-backend`，前端使用 Vite thesis 配置，Agent 使用 `dist/server.js`。更新 Go 或 Agent 源码后需重建并重启对应进程。

这些任务属于当前登录会话。停止独立后台任务可执行 `launchctl remove <任务标签>`，随后可按上面的命令手动启动。

## Pi 智能分析

左侧「智能分析」进入 [Agent 工作台](http://127.0.0.1:5175/agent)。在 Go 后端和前端之外，另开终端运行 Pi 服务。

```sh
cd agent-service
npm ci --ignore-scripts
npm run build
npm start
```

主控复用 Pi Agent Core 做任务调度、证据汇总和提案生成。数据专家与运维专家分别通过本机 MCP stdio 获取授权范围内的采样证据和手册依据。分析、执行事件和证据按账号保存。业务提案由用户在对话卡片中确认，协查申请由平台管理员审批后生效。

智能分析页支持连续追问、会话切换、停止生成、低／中／高思考强度、删除恢复及会话记忆面板。会话保存在 `agent_conversations`，每轮问题与回复仍保存在关联任务中；原分析记录已保留为独立会话。消息通过鉴权 SSE 流式展示，点击当前或历史证据编号可打开出处、执行过程和采样趋势图。会话、任务、删除记录及摘要均按账号隔离；模型默认使用本会话最近五轮，早期记录通过归档工具按需查阅。每个会话的记忆同时受账号与权限指纹约束。产品文案与动态来源显示已规范，原始采样数值和用户输入保留。

模型密钥位于被 Git 忽略、权限为 0600 的私有配置。热轧手册按设备和 L1–L3 分级。加热炉联锁手册由 Go 从密文仓检索，其余手册由 BM25 检索。配置和接口见 [Agent 服务说明](agent-service/README.md)。

## 数据与环境

- Go 入口仅监听 `127.0.0.1:8092`，前端将同源的 `/api/thesis` 请求代理到该地址。两端运行时均只使用本机。账号、权限、Agent 会话和密文访问审计接入本机 PostgreSQL 的 `industrial_thesis`。MongoDB 与 MinIO 承载 [Phase 1B 密文切片](docs/superpowers/plans/2026-12-03-phase1b-online-vault.md)。
- RHF-01 在 2026-11-08 的 288 点由 AES-GCM 信封提供，其他时段继续使用内存回放。全量回放包含 10 台设备、20 项指标，每台设备有 2,016 个采样点，从 2026-11-02 08:00 至 2026-11-09 07:55，每 5 分钟一个采样点。总计 20,160 个设备采样点、40,320 个指标读数，界面统一显示 UTC+8。大屏的采样计数只统计当前账号可见设备。
- 两台步进梁加热炉的温度曲线和上限整体增加 390 °C，原压力曲线作为烟道静压演示。引风机沿用原转速与电流序列。趋势与告警引用同一采样源，工艺示意、读数和阈值均为演示设定。
- 既有设备编码为 `RHF-01`、`RHF-02` 和 `IDF-01`。2026-11-07 08:00 开始的原有 48 小时采样及两条告警继续可用。1 号炉烟气引风机 2026-11-08 14:30 首次低于 1,000 rpm，1 号步进梁加热炉 15:00 首次高于 1,240 °C，此前的设备历史链接仍可访问。
- 新增设备为 2 号炉引风机 `IDF-02`、出炉辊道 `RLT-01`、粗轧 `RM-01`、精轧 `FM-01` 和层流冷却供水泵 `CLP-01`。新增五次阈值事件，合计七条历史告警。设备状态依据末次采样是否仍然越限生成，历史事件恢复后可显示正常。
- 上游源码版本分别是 Go `806cdf4415dedda5b4d39dfbbc0b7084be5074d4` 和 Vue `37ea5796c1c2b42a86509304840bd42cb1fa63ed`。本地以这两份 GitLab 快照为底稿。

## API

| 方法 | 相对 `/api/thesis` 的路径 | 输入和返回数据 |
| --- | --- | --- |
| GET | `/healthz` | 本机服务状态 |
| POST | `/login` | JSON `username` 和 `password`，返回 `token` |
| GET | `/session` | 账号信息、有效权限和授权版本 |
| GET | `/overview` | 授权设备、告警、采样范围和总览计数 |
| GET | `/devices` | 授权设备及末次采样 |
| GET | `/devices/:code/history` | 可选 `from`、`to` 采用 RFC3339，端点均包含 |
| GET | `/alerts` | 授权告警 |
| GET | `/alerts/:id` | 告警的阈值、触发采样与排查提示 |

业务接口使用 `Authorization: Bearer <token>`，返回 `code`、`message`、`data`。未登录为 401，设备或告警越权为 403，时间参数错误为 400，找不到设备或告警为 404。

### 系统管理与授权

「设备分组」支持新建分组、修改名称、调整设备归属和删除未被设备或授权引用的分组。账号授权由角色与设备组或单设备组成。角色的功能权限从数据库目录读取，前端以功能决定入口可见性，后端对每台设备检查实际权限。单个角色可在多个分组复用，一台设备只归属一个组。运维手册是共用知识，在角色中启用 AI 数据分析后可单独开放检索和运维 Agent 分析。

| 权限码 | 生效位置 |
| --- | --- |
| `assets.read` | 总览、设备档案、产线大屏、`/overview` 和 `/devices` |
| `telemetry.read` | 采样分析、回放与 `/devices/:code/history`。AI 取历史数据时也需要该设备的此项权限 |
| `alarms.read` | 告警列表与详情、总览和 AI 返回中的告警 |
| `analysis.use` | Agent 工作台、`/api/agent/*` 和受设备范围约束的 `/agent/*` 数据接口 |
| `knowledge.read`、`knowledge.l2`、`knowledge.l3` | 逐级开放当前设备范围的运维手册 |
| `workorder.manage` | 在授权设备范围内提议并确认工单和告警研判 |
| `access.manage` | 系统管理，限内置管理员 |

| 方法 | 相对 `/api/thesis` 的路径 | 输入或行为 |
| --- | --- | --- |
| GET | `/access` | 权限目录、角色、分组、设备归属和账号授权 |
| POST / PUT | `/access/groups` / `/access/groups/:id` | 新建填写组编码和名称，编辑修改名称 |
| DELETE | `/access/groups/:id` | 删除无设备和账号授权引用的分组，仍有关联时返回 409 |
| PUT | `/access/devices/:code/group` | JSON `groupId` |
| POST / PUT | `/access/roles` / `/access/roles/:id` | 角色名称、编码及选中的权限 |
| DELETE | `/access/roles/:id` | 删除未被账号引用的自定义角色，仍有关联或为内置角色时返回 409 |
| POST / PUT | `/access/users` / `/access/users/:username` | 创建账号或保存其状态和角色范围 |
| POST | `/access/users/:username/reset-password` | 管理员提交 `password` 为普通账号设置新密码，返回 `saved`。新密码立即生效，旧登录会话失效 |

PostgreSQL 使用 `users` 保存身份和凭据，`access_roles` 与 `access_permissions` 保存角色和权限目录，`access_role_permissions` 保存两者的多对多关系，`access_grants` 保存带范围的账号角色关系，授权行有稳定主键，调整账号资料时保留现有授权编号。`asset_groups` 和 `asset_group_members` 保存分组与设备归属，`access_state` 保存迁移版本与前端授权缓存版本。Agent 的会话与任务分别存入 `agent_conversations` 和 `agent_tasks`。任务的状态、归属与时间以关系列为准，JSONB 保存结果、事件和证据。

## 构建验证

```sh
(cd backend && go test ./... && go build ./... && go vet ./...)
(cd frontend && npm run build)
```

前端 `npm run build` 检查并构建当前毕设入口，产物位于 `frontend/dist-thesis`。可在后端运行时使用 `npm run preview` 在本机 4175 端口预览。上游依赖锁中 Vite 插件的 peer 约束与 Vite 版本有冲突，安装沿用原锁文件并加 `--legacy-peer-deps`。
