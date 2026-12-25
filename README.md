# 钢铁厂热轧一线智能运维平台

面向钢铁厂热轧一线场景的工业智能运维与数据安全访问平台，集成**产线三维监控、现场运维协同、多智能体辅助诊断、分层权限治理**以及**基于 RCR-CP-ABE 与 AES-256-GCM 的混合加密实验实现**。

业务覆盖热轧一线的板坯加热、烟气治理、轧制输送与层流冷却共 10 台核心设备，实现从页面菜单权限、逐设备范围控制到多智能体密文解密与全链路审计的一体化闭环。

---

## 核心功能

- **产线总览与 3D 可视化大屏（`/overview`、`/visualization`）**
  - 按当前账号授权设备动态渲染 Three.js 三维热轧产线模型（无 WebGL 环境自动降级为工艺流图），支持设备定位、时间轴工况回放，以及携带设备、指标与时段一键跳转趋势页或 AI 工作台。
  - 独立可视化大屏提供工段筛选、设备联动、指标切换、24 小时 / 3 天 / 7 天历史趋势、告警详情联动与全屏展示，与工作台共用实时登录权限。
- **监控分析与现场运维（`/devices`、`/trends`、`/replay`、`/alerts`、`/operations`）**
  - 覆盖 10 台热轧设备与 20 项核心监测指标，支持历史曲线分析、时空回放、持续模拟采样启停、阈值告警详情、检修工单流转、班次通报与个人中心 SMTP 告警邮件通知。
- **多智能体智能分析工作台（`/agent`）**
  - 采用协调器（Coordinator）与专业执行体分离的多智能体架构：**数据智能体（`actor:data`）**负责授权范围内的时序采样统计与异常诊断，**运维智能体（`actor:maintenance`）**负责分级规程与联锁手册检索及工单建议。
  - 支持流式多轮对话、模型切换、思考深度调节、会话记忆管理、归档回收与结构化证据追溯。
- **格 CP-ABE 密文保护与安全演示（`/security`）**
  - 在线采样按设备和北京时间自然日管理活动密钥段，用 **格 CP-ABE 加密每段数据密钥**，用 **AES-256-GCM 逐条加密采样**。每条采样使用独立随机数，附加认证数据绑定设备、时间与段头摘要。跨天、服务重启或暂停后恢复采样会建立新段。一次直接历史查询对每个命中的密钥段解密一次数据密钥。
  - 密码服务拆分为**签发隔离进程（`:8095`，独占主密钥）**与**在线加密与解密进程（`:8094`，持有公参并按需读取已签发的属性私钥）**，默认属性全集覆盖 10 台设备、74 项属性。旧版兼容范围为 21 项属性。权限版本号 `revision` 用于在线撤权联动失效。
  - 提供 **A–D 隔离沙箱验证**（授权读取、缺能力拒访、跨主体越域拒访、独立私钥分量拼接实验与阳性对照）、解密条件试算与密钥签发台账。
- **细粒度权限树与审计性能看板（`/access`、`/audit-bench`）**
  - 支持五大模块分层权限树（生产监控、现场运维、AI 分析、规程资料、安全与治理），菜单、全局搜索、路由守卫与后端接口共用同一套权限控制，按设备组与单台设备合并生效，提供保存前逐设备授权预览。
  - 访问审计台账完整记录每次密文访问的 **5 段耗时**（存储读取、密钥签发、ABE 算法、ABE 传输、AES 解密）；性能实验页内置微基准（格 CP-ABE vs BSW07）、固定访问三方案对比及双模型在线端到端实测图表与 CSV/JSON 导出。

---

## 目录结构

```text
.
├── frontend/          # 前端工作台（Vue 3 + TypeScript + Element Plus + ECharts + Three.js）
├── backend/           # 核心业务与密文访问网关（Go + Gin + PostgreSQL / MongoDB / MinIO / Redis）
├── agent-service/     # 多智能体协同编排服务（TypeScript + Node.js + MCP）
├── crypto-service/    # RCR-CP-ABE 格密码服务、隔离沙箱与三层评测脚本/数据（Python + FastAPI）
└── docs/              # 系统架构设计文档与验证记录
```

---

## 系统架构与端口规划

[系统架构与混合加密流程图](docs/figures/README.md) · [采样加密对照实验](crypto-service/README.md#采样混合加密对照)

当前格密码实验配置为 `rcr_short_ternary_n256_q24`，环维度为 256，环向量维度为 26，模数为 2²⁴，主体绑定向量采用三元短向量。参数筛选与解密正确性实验已记录，具体参数的安全强度、采样近似和原论文安全性证明的适用范围仍需理论分析。详见[密码服务实验说明](crypto-service/README.md#采样和验证)。

| 服务 / 组件 | 技术栈 | 默认本机地址 | 主要职责 |
| --- | --- | --- | --- |
| 前端工作台 | Vue 3 / Vite | `http://127.0.0.1:5175` | 监控大屏、AI 工作台、加密演示、审计与系统管理 |
| 核心网关 | Go / Gin | `http://127.0.0.1:8092` | 身份会话、分层权限、密文读写、持续采样、告警与审计 |
| 多智能体服务 | Node.js / TS | `http://127.0.0.1:8093` | 协调器路由、数据/运维智能体、流式 SSE 与对话持久化 |
| 密码加解密服务 | Python / FastAPI | `http://127.0.0.1:8094` | 在线 `encaps` / `decaps` 与版本号校验（不接触主密钥） |
| 密码签发服务 | Python / FastAPI | `http://127.0.0.1:8095` | 属性私钥 `extract` 签发与 A–D 隔离沙箱验证 |
| PostgreSQL | PG 16 | `127.0.0.1:5432` | 账号权限树、逐设备授权、工单/通报、AI 会话与审计台账 |
| MongoDB | Mongo 8.0 | `127.0.0.1:27017` | 历史单日密文信封、全设备实时分段密文与手册信封头 |
| MinIO | MinIO | `127.0.0.1:9000` | 三类运维手册的 AES-GCM 章节密文（内容寻址校验） |
| Redis | Redis 7.4 | `127.0.0.1:6382` / `:6383` | 登录会话表（单账号 3 端上限）与版本绑定的加密读缓存 |

---

## 本地运行

### 1. 基础容器与本地配置

本地运行依赖 PostgreSQL、MongoDB、MinIO 与 Redis（均仅绑定 `127.0.0.1` 回环地址）：

- **PostgreSQL**：复制 `backend/config/accounts.example.yaml` 为 `backend/config/accounts.local.yaml`（权限 `0600`，已加入 Git 忽略）并填写本地 `industrial_thesis` 数据库连接。
- **Redis 会话与读缓存**：会话库默认 `127.0.0.1:6382`（可用 `THESIS_REDIS_ADDR` / `THESIS_REDIS_PASSWORD` 覆盖）；短期加密读缓存默认 `127.0.0.1:6383`（可用 `THESIS_TELEMETRY_CACHE_ADDR` 覆盖，缓存键绑定账号、主体、权限版本、设备与时段并用 AES-GCM 封存）。
- **账号注册与短信验证**：注册填写账号、显示名称和密码，手机号选填。新账号默认获得平台级基础用户角色，可浏览完整三维产线模型、使用无设备工具的普通 AI 对话，并申请设备授权。个人中心可验证或更换手机号。验证码登录仅接受已验证手机号关联的现有账号，不自动开户。短信使用 Spug 的短信模板地址，通过环境变量 `THESIS_REGISTRATION_SPUG_URL` 或本机权限为 `0600` 的 `~/.local/state/industrial-thesis/sms-spug.url` 配置。验证码经 Redis 限时、限次校验，模板凭据不得提交到仓库。
- **告警邮件（可选）**：通过环境变量 `THESIS_SMTP_ADDR`、`THESIS_SMTP_FROM`、`THESIS_SMTP_USERNAME`、`THESIS_SMTP_PASSWORD` 或本机 `~/.local/state/industrial-thesis/smtp.json`（权限 `0600`）配置 SMTP；支持个人中心 6 位验证码绑定与随时启停。
- **密文库与模型配置**：密码服务凭据与主密钥位于仓库外 `~/.local/state/industrial-thesis/phase1b/`；模型 API 配置位于 `agent-service/config/` 下的本地忽略文件，详见 [Agent 服务说明](agent-service/README.md) 与 [密码服务说明](crypto-service/README.md)。

### 2. 启动各服务

```sh
# 1. 启动密码服务（在线加解密端 :8094 与签发端 :8095，详见 crypto-service/README.md）
cd crypto-service
uv sync

# 2. 启动 Go 核心后端（:8092）
cd backend
go run .

# 3. 启动多智能体编排服务（:8093）
cd agent-service
npm ci --ignore-scripts
npm run build
npm start

# 4. 启动前端工作台（:5175）
cd frontend
npm ci --legacy-peer-deps
npm run dev
```

浏览器访问 `http://127.0.0.1:5175/`。首次初始化空库时，可通过环境变量 `THESIS_ADMIN_PASSWORD`、`THESIS_OPERATOR_PASSWORD`、`THESIS_VIEWER_PASSWORD` 写入初始账号密码（采用 `bcrypt` 哈希存储，已存在账号不会被覆盖）。

---

## 权限模型概览

RBAC 管理用户、角色和设备范围。后端按设备合并整组与单台设备授权，派生主体类型和设备能力属性。格 CP-ABE 用这些属性控制数据密钥的解密。权限变更后，服务端按最新 `revision` 拒绝旧版本的在线解密请求和缓存读取。该检查无法撤回已经取得的明文，也无法阻止持有匹配旧私钥和旧密文副本的人离线解密。

默认格密码属性全集共有 74 项。主体类型占 3 项，10 台设备的采样读取能力占 10 项，三类普通规程能力及对应的数值规程能力各占 30 项，另有 1 项通用基础规程能力。实际私钥按照访问主体、用途和有效授权签发属性子集。旧版在线兼容范围包含 21 项属性。

| 权限模块 | 主要权限项 | 控制范围 |
| --- | --- | --- |
| **生产监控** | `page.overview`、`page.board`、`page.devices`、`page.trends`、`page.replay` | 产线总览、3D 大屏、设备台账、数据趋势、时空回放各自独立控制 |
| **现场运维** | `alarms.read`、`workorder.read`、`workorder.manage`、`notice.read`、`notice.publish`、`access.request` | 告警查看、工单读写分离、班次通报读写分离、跨设备协查申请 |
| **AI 分析** | `analysis.use` | AI 工作台入口及对应设备的智能体分析与数据取数授权 |
| **规程资料** | `knowledge.read`、`knowledge.l2`、`knowledge.l3` | 基础巡检、故障排查、内部工艺资料分别按设备授权并加密存储。首次安装和更新时需[发布手册](agent-service/README.md#发布运维手册) |
| **安全与治理** | `security.read`、`security.sandbox`、`audit.read`、`audit.export`、`access.manage` | 平台级加密台账、沙箱运行、审计查看、报告导出与系统管理 |

---

## 构建与测试验证

两份智能体端到端实验记录使用 Agent 版本 `6bc5dfa`，分别对应 `qwen-flash` 和 `qwen4-35b-a3b`。计费或额度异常单独统计并保留原始请求记录。成功样本用于耗时统计，具体结果及复算方法见[实际模型调用实验](crypto-service/README.md#实际模型调用实验)。

```sh
# Go 后端静态检查与单元测试
(cd backend && go vet ./router/thesis/... ./service/thesis/... && go test -count=1 ./router/thesis/... ./service/thesis/...)

# 多智能体服务编译与测试
(cd agent-service && npm run build && npm test)

# Python 密码服务测试
(cd crypto-service && .venv/bin/pytest -q)

# 前端类型检查与生产构建（产物位于 frontend/dist-thesis）
(cd frontend && npm run build)
```
