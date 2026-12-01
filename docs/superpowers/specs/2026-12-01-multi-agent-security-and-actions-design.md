# 基于 Pi Agent Core 的三智能体安全协同、抗注入脱敏与工业闭环能力设计文档

- **文档日期**：2026-12-01
- **适用系统**：钢铁厂热轧一线智能运维平台（《基于格 ABE 的智能体安全数据访问系统设计与实现》）
- **演进定位**：在接入 Python 格 CP-ABE 密码内核前，一次性将 `agent-service`、`backend` 与 `frontend` 的多智能体架构升级为**“严格三角色最小权限 + 抗注入确定性脱敏 + 全产线分级知识库 + 人工确认业务闭环”**，并与后续格 ABE 的 `(username, agentRole)` 属性私钥模型 100% 同构对齐。

---

## 1. 核心设计目标

1. **真·三智能体职责与凭证隔离**：基于 `@earendil-works/pi-agent-core` 与标准 `MCP stdio` 子进程，将单主控全包结构拆分为 `coordinator`（主控调度）、`data`（数据诊断）、`maintenance`（运维规程与业务提案）三个独立智能体，彻底收回主控直接查数与查手册的越界能力。
2. **动态多角色下的「可用不可见」与抗注入防御**：与 `/system` 动态角色权限矩阵深度打通，依靠**网关确定性算子脱敏 + 强类型跨智能体信封 + HMAC 委派断言 + 写操作人工确认隔离**四道物理边界，在不依赖“大模型自觉保密”的前提下防御直接越狱诱骗、间接提示词注入与代理人混淆（Confused Deputy）。
3. **专业级工业时序诊断能力**：补齐全车间一键巡检、连续越限区间与拐点斜率提取、上下游交叉时滞相关（Lead-Lag Cross-Correlation）三项深度诊断算子。
4. **覆盖 10 台设备的三级密级（`L1/L2/L3`）专业知识库**：替换原有的 21 行演示文件，建立 6 份覆盖热轧全线 10 台设备的结构化工艺与故障排查手册，并用带设备同义词扩展的 BM25 算法升级检索准确度。
5. **可落地的工业平台内业务操作闭环**：参考社区智能管家 `propose → 卡片审批 → 幂等执行` 的成功经验并做工业级安全升级，新增**故障检修工单闭环、告警研判流转与车间班次通报、越权协查权限申请审批流、工作台精准联动导航卡**四大动作能力。

---

## 2. 总体多智能体协同与安全边界架构

```mermaid
flowchart TB
    User["登录用户（绑定 /system 动态角色与设备组范围）"]
    UI["前端 /agent 工作台（三角色轨迹 + 审批动作卡 + 联动导航卡）"]

    subgraph AgentSvc["Node.js 多智能体服务 (Pi Agent Core + MCP, :8093)"]
        Coord["主控 Agent (coordinator)\n工具: get_catalog / consult_data / consult_maintenance / propose_navigation / query_platform_records / propose_action"]
        DataA["数据诊断 Agent (data)\n独立 MCP 子进程 (role=data)\n工具: scan_workshop_anomalies / query_alarms / query_metric_history / compare_metrics"]
        MaintA["运维规程 Agent (maintenance)\n独立 MCP 子进程 (role=maintenance)\n工具: search_knowledge"]
    end

    subgraph GoGateway["Go 安全治理与业务网关 (:8092)"]
        Verify["JWT 会话校验 + X-Agent-Delegation HMAC 验签"]
        DiagOp["确定性受控诊断算子\n(无 telemetry.read 时仅输出定性枚举，原始浮点数不出网关)"]
        KBGate["L1 / L2 / L3 分级知识网关\n(超密级原文绝不进入任何 LLM 上下文)"]
        ActionAPI["业务提案与人工确认执行器\n(/actions/:id/approve 禁止任何 Agent 凭证调用，FOR UPDATE 幂等落库)"]
    end

    PG[("PostgreSQL (industrial_thesis)\nRBAC 表 + 会话/任务表 + 工单/通报/告警状态/权限申请/动作提案表")]

    User --> UI
    UI -- "提问 / SSE 流" --> Coord
    Coord -- "TypeBox 强类型参数 (禁传用户自由原话)" --> DataA
    Coord -- "白名单统计摘要 + 强类型枚举" --> MaintA
    DataA -- "Bearer + X-Agent-Delegation(role=data)" --> Verify
    MaintA -- "Bearer + X-Agent-Delegation(role=maintenance)" --> Verify
    Coord -- "Bearer + X-Agent-Delegation(role=coordinator)" --> Verify
    UI -- "人类亲手点击「确认执行」(仅限纯用户 Bearer)" --> ActionAPI
    Verify --> DiagOp
    Verify --> KBGate
    Verify --> ActionAPI
    DiagOp --> PG
    KBGate --> PG
    ActionAPI --> PG
```

### 2.1 四道抗注入与防诱骗硬边界（与后续格 ABE 无缝衔接）

| 安全机制 | 防御目标 | 工程实现规则 | 后续格 CP-ABE 衔接映射 |
| :--- | :--- | :--- | :--- |
| **① 服务间签名委派断言 (`X-Agent-Delegation`)** | 防代理人混淆、防工具参数伪造角色 | `agent-service` 与 `backend` 共享本机 HMAC-SHA256 密钥（未配置环境变量时由本机受保护文件自动协商生成），签发绑定 `username + taskId + agentRole + exp(5min)` 的断言头；Go 核验 `JWT.sub == assertion.username` 后才放行对应角色接口。 | 直接作为 Go 网关查询 `abe_subject_keys(paramsId, username, agentRole)` 的唯一可信身份索引。 |
| **② 网关层确定性算子脱敏（可用不可见）** | 防低权限角色通过越狱/编码套取原始采样读数 | 当用户在授权设备上拥有 `analysis.use` 但**无** `telemetry.read` 时：`/agent/devices/:code/history` 仍返回 `403`（原始点阵绝不离开 Go 进程）；`data` Agent 改调 Go 受控诊断接口 `/agent/diagnose/:code`，由 Go 纯代码计算越限状态、趋势方向、持续时长分档与上下游先后顺序，销毁原始浮点数组后仅返回定性枚举对象。任何 LLM 上下文均不含原始读数。 | 对应属性粒度拆分：`scope:telemetry_raw`（解密返回曲线）与 `scope:telemetry_diag`（网关解密后仅进受控算子）。 |
| **③ 超密级知识零明文入模 + `<untrusted_evidence>` 隔离** | 防越狱套取 L2/L3 涉密工艺配方；防手册/通报中的间接提示词注入 | 高于当前用户角色密级（`L1/L2/L3`）的知识章节在检索层直接拦截，仅返回 `{ lockedCount, requiredClearance }` 元数据，**原文绝不进入 `maintenance` 或 `coordinator` 上下文**；已授权切片统一包裹在 `<untrusted_evidence>` 数据边界内，且 `maintenance` 无任何查数或写库工具。 | 后续直接映射为 `clearance:L1 / L2 / L3` 策略叶子，超密级切片在密码层 `Decaps → ⊥`。 |
| **④ 强类型跨 Agent 信封 + 写操作「仅提案、禁执行」** | 防用户注入话术跨 Agent 传染；防间接注入静默篡改业务数据 | `consult_data` / `consult_maintenance` 仅接受 `TypeBox` 严格校验的设备编码、指标键与枚举类型，拒绝透传自由长文本；所有写操作工具仅创建 `status = 'pending'` 的 `agent_action_proposals` 记录，`POST /api/thesis/actions/:id/approve` **显式拒绝携带 `X-Agent-Delegation` 的请求**，必须由前端人类会话点击确认并以 `SELECT ... FOR UPDATE` 幂等执行。 | 权限申请审批通过后直接更新 `access_grants`，后续同步触发属性权威 `Extract` 重签发私钥。 |

---

## 3. 动态多角色权限目录扩展（`/system` 无缝可配）

在 `access_permissions` 表（`schema_version = 3` 平滑迁移）中扩展细粒度能力项，使管理员可在 `/system`「角色权限」二维开关矩阵中为任意内置或自定义角色自由组合：

| 权限码 (`id`) | 名称 | 范围 | 作用与联动规则 |
| :--- | :--- | :--- | :--- |
| `assets.read` | 设备档案 | `device` | 基础可见权（查看设备、总览与大屏） |
| `telemetry.read` | 历史采样与回放 | `device` | 直读历史曲线；**关闭但开启 `analysis.use` 时，AI 自动切换为「受控定性代算」模式，隐藏原始采样数值与曲线** |
| `alarms.read` | 告警记录与研判 | `device` | 查看设备告警，并可通过 AI 发起告警确认/研判备忘提案 |
| `analysis.use` | AI 智能分析 | `device` | 允许在 `/agent` 对该设备发起诊断与导航 |
| `knowledge.read` | 巡检规程 (L1) | `device` | 允许检索 L1 日常感官与点检规程（依赖 `analysis.use`） |
| `knowledge.l2` | 联锁机理 (L2) | `device` | 允许检索 L2 热工耦合、传动与联锁故障树（依赖 `knowledge.read`） |
| `knowledge.l3` | 核心配方 (L3) | `device` | 允许检索 L3 涉密控冷配方与内部事故复盘（依赖 `knowledge.l2`） |
| `workorder.manage` | 检修派单与通报 | `device` | 允许发起/流转该设备组的检修工单及发布车间运行通报 |
| `access.manage` | 系统管理与审批 | `platform` | 内置 `administrator` 持有，管理账号角色并审批越权协查申请 |

- **默认迁移兼容**：
  - 既有拥有 `knowledge.read` 的 `operator` 角色自动补齐 `knowledge.l2` 与 `workorder.manage`；
  - 新增内置参考角色 `chief_engineer`（「工艺总工」，含 `L1+L2+L3` 及全套业务权限），并为 `admin` 账号开启完整体验权限；既有账号与授权编号 `access_grants.id` 完整保留。

---

## 4. 三智能体工具集与工业深度诊断算子

### 4.1 主控调度智能体 (`coordinator`)
- `get_catalog`：调用 Go `GET /api/thesis/agent/catalog`，仅返回授权设备的编码、名称、分组、工段、指标定义（含单位与阈值方向，不含敏感读数）、回放时间起止及用户在各设备上的权限位掩码（供主控感知某设备是直读模式还是受控脱敏模式）。
- `consult_data`：向 `data` 智能体派发结构化诊断任务：
  - 参数：`{ taskKind: 'workshop_scan' | 'single_trend' | 'lead_lag' | 'alarms', deviceCodes?: string[], metrics?: string[], from?: string, to?: string }`。
- `consult_maintenance`：向 `maintenance` 智能体派发规程核查任务：
  - 参数：`{ focus: '异常机理' | '联锁核查' | '现场SOP' | '应急处置', deviceCodes: string[], evidenceIds: string[] }`（仅传递经权限过滤后的结构化统计或定性特征）。
- `query_platform_records`：只读查询平台业务协同记录（在途/历史检修工单 `workorders`、最新车间交接班通报 `notices`、当前账号或待管理员审批的权限申请 `access_requests`）。
- `propose_action`：在对话中生成待人工确认的结构化动作提案卡（支持 `create_workorder`、`update_workorder`、`acknowledge_alert`、`publish_notice`、`request_access`、`approve_access_request` 六类动作）。
- `propose_navigation`：生成前端工作台精准跳转卡（跳转目标支持 `/replay` 时空回放、`/dataCenter` 单机或双机叠加趋势、`/device/:code` 设备孪生、`/homePage` 3D 沙盘定位）。

### 4.2 数据诊断智能体 (`data`) —— 深度时序算子
1. **`scan_workshop_anomalies`（全产线/分组一键异常巡检）**：
   - 一次扫描当前授权设备在窗口内的健康态势，按严重度排序返回异常设备清单、越限段数、累计越限分钟数及末次是否恢复（若某设备无 `telemetry.read`，自动走 Go 受控定性汇总）。
2. **`query_metric_history`（升级越限段与拐点斜率分析）**：
   - 新增连续越限区间提取 `breachWindows: { start, end, durationMinutes, peakValue, recovered }[]`；
   - 新增变化速率 `slopePerHour`、波动标准差 `stdDev` 与最大突变拐点 `changePoint: { time, delta }`；
   - 保留 `series`（≤60 点抽样）供有 `telemetry.read` 权限的角色在聊天框内直接渲染 ECharts 曲线。
3. **`compare_metrics`（升级 `±120 分钟` 交叉时滞关联 Lead-Lag）**：
   - 除同步皮尔逊相关系数 `correlation` 外，在 `lagSteps ∈ [-24, +24]`（每步 5 分钟，共 `±120 分钟`）滑动计算滞后相关序列，输出峰值相关系数 `peakCorrelation`、对应滞后分钟数 `lagMinutes`（如 `IDF-01 rpm 领先 RHF-01 temperature 30 分钟，peakCorrelation = -0.88`）及双方首次越限时间差 `breachLeadMinutes`。
4. **`query_alarms`**：返回告警及关联处置状态（`unacknowledged | investigating | resolved`）与关联工单号。

### 4.3 运维规程智能体 (`maintenance`) —— 全产线 6 份分级手册 + BM25 检索
在 `agent-service/knowledge/` 下建立带 YAML Frontmatter（声明 `docId`、`title`、`clearance: L1 | L2 | L3`、`devices: [...]`、`groups: [...]`）的 6 份专业手册：
1. `01-l1-general-inspection.md`（`L1`）：热轧一线 10 台设备日常感官点检与安全巡检通用规程
2. `02-l1-auxiliary-equipment-sop.md`（`L1`）：出炉辊道（`RLT-01`）、高压除鳞泵（`HPP-01`）、粗轧液压站（`HYD-01`）与层流供水泵（`CLP-01`）运行点检标准
3. `03-l2-furnace-flue-interlock.md`（`L2`）：步进梁加热炉（`RHF-01/02`）与烟气引风机（`IDF-01/02`）热工耦合机理及烟道负压联锁排查手册
4. `04-l2-rolling-mill-fault-tree.md`（`L2`）：粗轧（`RM-01`）与精轧（`FM-01`）主电机过流、轧制力冲击与高压除鳞联锁故障树
5. `05-l3-laminar-cooling-recipes.md`（`L3`）：层流冷却高强钢核心控冷速率窗口、集管阀组配方表与内部工艺红线
6. `06-l3-cascade-incident-postmortems.md`（`L3`）：热轧一线典型跨工段连锁故障内部复盘档案（引风机变频器降频致炉温越限等根因档案）

检索层采用 **BM25 + 设备编码/中文别名精准加权**，并按服务端核实的该用户最高可用密级过滤，同时返回 `lockedHighClearanceCount` 供界面诚实提示受限状态（甚至引导用户一键发起协查权限申请）。

---

## 5. 业务闭环数据表与 API 设计（PostgreSQL `industrial_thesis`）

在 Go `backend/service/thesis/` 中新增 5 张结构化业务与审批表（全部外键约束完整、无冗余 JSON 状态列）：

1. **`maintenance_workorders`（检修工单表）**
   - `id TEXT PRIMARY KEY`（如 `WO-20261201-001`）、`device_code TEXT NOT NULL REFERENCES asset_group_members(device_code)`、`alert_id TEXT`、`title TEXT NOT NULL`、`priority TEXT CHECK (priority IN ('low','medium','high','urgent'))`、`status TEXT CHECK (status IN ('open','in_progress','resolved','closed'))`、`assignee_group TEXT REFERENCES asset_groups(id)`、`summary TEXT NOT NULL`、`checklist JSONB NOT NULL DEFAULT '[]'`、`created_by TEXT REFERENCES users(username)`、`created_at TIMESTAMPTZ`、`updated_at TIMESTAMPTZ`。
2. **`alert_dispositions`（告警研判状态表）**
   - `alert_id TEXT PRIMARY KEY`、`device_code TEXT NOT NULL`、`status TEXT CHECK (status IN ('unacknowledged','investigating','resolved'))`、`note TEXT NOT NULL`、`workorder_id TEXT REFERENCES maintenance_workorders(id)`、`updated_by TEXT REFERENCES users(username)`、`updated_at TIMESTAMPTZ`。
3. **`shift_notices`（车间交接班运行通报表）**
   - `id BIGSERIAL PRIMARY KEY`、`group_id TEXT REFERENCES asset_groups(id)`（`NULL` 表示全车间通报）、`title TEXT NOT NULL`、`content TEXT NOT NULL`、`severity TEXT CHECK (severity IN ('info','warning','important'))`、`author TEXT REFERENCES users(username)`、`created_at TIMESTAMPTZ`（初始种子内置 2 条真实感交接班通报，开箱可查）。
4. **`access_requests`（越权协查权限申请表）**
   - `id BIGSERIAL PRIMARY KEY`、`requester TEXT NOT NULL REFERENCES users(username)`、`requested_role_id TEXT NOT NULL REFERENCES access_roles(id)`、`group_id TEXT REFERENCES asset_groups(id)`、`device_code TEXT REFERENCES asset_group_members(device_code)`、`reason TEXT NOT NULL`、`status TEXT CHECK (status IN ('pending','approved','rejected'))`、`reviewed_by TEXT REFERENCES users(username)`、`reviewed_at TIMESTAMPTZ`、`created_at TIMESTAMPTZ`（管理员批准时在同一数据库事务内自动 `INSERT INTO access_grants ... ON CONFLICT DO NOTHING` 并递增 `access_state.revision`！）。
5. **`agent_action_proposals`（AI 动作提案与幂等审批表）**
   - `id UUID PRIMARY KEY`、`conversation_id UUID`、`task_id UUID`、`owner TEXT NOT NULL REFERENCES users(username)`、`action_type TEXT NOT NULL`、`device_code TEXT`、`title TEXT NOT NULL`、`summary TEXT NOT NULL`、`payload JSONB NOT NULL`、`status TEXT NOT NULL CHECK (status IN ('pending','approved','rejected'))`、`result_json JSONB`、`created_at TIMESTAMPTZ`、`decided_at TIMESTAMPTZ`。

### 新增 Go 接口（挂于 `/api/thesis`）
- **Agent 专用受控接口（须同时验签 `Bearer` + `X-Agent-Delegation`）**：
  - `GET /agent/catalog`：脱敏设备/分组/指标目录 + 单机有效权限映射；
  - `GET /agent/diagnose/:code`：Go 内部确定性受控诊断算子（仅需 `analysis.use`，不返回任何原始采样浮点数）；
  - `GET /agent/knowledge-access`：返回当前账号在指定设备范围上允许直读的最高知识密级（`0 | 1 | 2 | 3`）；
  - `POST /agent/proposals`：创建 `pending` 动作提案（严禁直接修改业务表）。
- **前端与业务接口（仅限人类 `Bearer` 会话，`/actions/:id/approve` 显式拒绝 `X-Agent-Delegation`）**：
  - `GET /workorders`、`GET /notices`、`GET /access-requests`（在 `/agent` 侧栏/卡片及 `/system` 待办提醒中可看）；
  - `POST /actions/:id/approve`、`POST /actions/:id/reject`（`SELECT ... FOR UPDATE` 悲观锁幂等执行提案，返回生成的工单号、通报 ID 或新授权结果）。

---

## 6. 前端升级点（保持全站无 AI 廉价感、冷雾与暗夜双主题统一）

1. **`/agent` 对话消息（`AgentMessage.vue`）升级**：
   - **三角色接力轨迹条**：思维/执行链清晰区分 `主控调度`、`数据专家`、`运维专家` 三种角色标签与分段耗时；
   - **受控脱敏证据徽章**：当证据带有 `redacted: true` 或 `lockedHighClearanceCount > 0` 时，展示克制的锁形状态条（说明已通过受控算子完成诊断、原始曲线或高密级配方按当前角色权限隐藏）；
   - **内嵌【待确认业务动作卡】（Action Proposal Card）**：在助手回复下方渲染精致操作卡（展示检修工单要素 / 告警研判 / 交接班通报 / 权限申请详情），提供 **`[ 确认执行 ]` / `[ 取消 ]`** 按钮，点击后原地无刷新更新为 `✓ 已生成工单 WO-...` 状态；
   - **内嵌【工作台精准联动卡】（Navigation Card）**：一键带时间窗与指标参数跳转回放、双机对比或 3D 车间定位。
2. **`/alerts` 与 `/system` 轻量联动**：
   - `/alerts` 列表与详情显示告警最新研判状态（如 `排查中 · 关联工单 WO-...`）；
   - `/system` 顶部若有 `pending` 的协查权限申请，显示简洁待审批提示条，管理员既可在 `/system` 一键批准，也可在 `/agent` 对话中让 AI 列出来点击批准。

---

## 7. 验证与回归测试计划

1. **Go 后端测试（`go test -count=1 ./...`）**：
   - 保留既有全部 RBAC 与密码吊销单测；
   - 新增：`X-Agent-Delegation` 签名防伪造测试、无 `telemetry.read` 角色调 `/agent/diagnose/:code` 零原始浮点数返回测试、`agent_action_proposals` 拒绝 Agent 凭证直接 `/approve` 测试、权限申请批准自动写入 `access_grants` 事务测试。
2. **Agent 服务测试（`npm test`）**：
   - 平滑兼容原有证据核验与撤权中断能力；
   - 新增：三智能体职责隔离测试、越限区间与 Lead-Lag 时滞相关性计算精度测试、L1/L2/L3 分级 BM25 检索与超密级零明文入模测试、**4 组抗注入与防诱骗安全单测**（直接越狱诱骗、跨智能体参数注入拦截、文档间接提示词注入隔离、写操作仅提案不静默执行）。
3. **前端类型与生产构建（`npm run build`）**：`vue-tsc` 零报错通过。
