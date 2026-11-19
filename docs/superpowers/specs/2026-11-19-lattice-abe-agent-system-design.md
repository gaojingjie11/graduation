# 基于格 ABE 的智能体安全数据访问系统——总体架构与演进设计文档

- **文档版本**：v3（实施与实验计划）
- **文档日期**：2026-11-19
- **适用分支基线**：`design/timeline-workspace`（`8768e59`；当前前端构建、Go 单测与 Agent 20 项单测全部通过，作为加密接入前回归基线）
- **课题题目**：基于格 ABE 的智能体安全数据访问系统设计与实现
- **业务载体**：钢铁厂热轧一线智能运维平台（8 台设备、16 项监测指标、7 天确定性回放、7 条越限告警）
- **密码学理论依据**：环上抗合谋密文策略属性基加密（RCR-CP-ABE，Ring-LWE + RTB-OWFF + 小策略矩阵 SPM）

---

## 0. 已确定的实施决策

实施顺序为**复现论文算法 → 跑通单设备密文访问 → 完成对比实验 → 推广到全产线与三智能体**。第一轮从 Python 环运算和采样测试开始。

| 决策项 | 实施口径 |
| :--- | :--- |
| **格 CP-ABE** | 按论文 §2、§5、§6 实现环运算、陷门采样、策略矩阵和四项算法。按算法 1 使用 $q=2^k$，首轮使用 $n=256,\ q=2^{24},\ m=26$。这是一组实验起点，按 §3.2 的固定顺序筛选可用配置。 |
| **主体绑定向量** | 先按 §6.3 的随机向量形式实现均匀参考组。参考组用完规定的参数档位仍达不到正确性门槛时，切换到独立标识的三元短向量实验分支，分别保存两组结果。 |
| **智能体运行时** | 工程实现继续使用当前 Pi Agent Core + MCP。开题资料和论文登记为相对于任务书 Eino 的技术选型调整。 |
| **密文与业务链路** | Go 网关负责 AES-256-GCM，Python FastAPI 负责属性密钥签发和数据密钥封装。先加密 2026-11-08（UTC+8）的 RHF-01 采样和一份 L2 文档，用 operator 和 viewer 验证同一密文的授权差异。 |
| **双线性对照组** | 使用 BSW07，固定 Charm-Crypto v0.63 的 CPabe_BSW07、PBC 0.5.14 和 SS512。以此作为可复跑的历史性能参考，论文分别列出两组参数，比较指定实现的耗时和体积。 |

---

## 1. 设计目标与演进定位

本系统以钢铁厂热轧一线运维平台为真实业务载体，围绕任务书的核心命题——**“同一份真实密文，为什么有权限的智能体能读，无权限或合谋的智能体拿到密文也读不了，以及这次密码学安全访问多花了多少时间”**——构建端到端安全数据访问系统。

### 1.1 三步演进定位与现状

| 阶段 | 定位 | 当前基线状态 | 目标收口内容 |
| :--- | :--- | :--- | :--- |
| **第一步：基础工业数据平台** | 热轧产线三维可视化、设备孪生、趋势与告警管理 | 前端 95% 完成；Go 后端 75% 完成；存储层 35%（内存明文） | 补齐 MongoDB + MinIO 密文态持久化存储，修复领域元数据缺口与 JWT 持久化，收口明文出口 |
| **第二步：多智能体智慧平台** | 引入 Agent、MCP、RAG，实现可核验异常诊断 | 2-Agent + MCP + 20 项回归测试 90% 完成；RAG 30%（单文件关键词） | 在完成最小加密垂直切片验证后，升级为**三 Agent 隔离架构**（主控 / 数据 / 运维）与多文档分密级加密混合检索 RAG |
| **第三步：格 ABE 安全访问与评测平台** | 密文落盘、双维属性控制、越权/抗合谋验证、格 ABE vs 双线性对评测 | 尚未接入（0%） | **优先落地** Python FastAPI 密码服务与第一条加密垂直切片，再扩展至全产线、双线性对对照与 `/security`、`/audit-bench` 评测模块 |

### 1.2 核心设计原则

1. **密文态落盘与密码学强制执行**：业务时序数据块（按「设备 × 天」分块）、告警档案与分级运维手册在入库时即经 AES-256-GCM + 格 CP-ABE 加密落盘，MongoDB 与 MinIO 中不保留敏感业务明文。
2. **双维最小权限（用户属性 ∩ 智能体能力属性）**：为不同用户与不同职能智能体的组合颁发独立属性私钥，主控不持有业务密文解密属性，数据 Agent 与运维 Agent 彼此无法解密对方域的密文。
3. **可验证的抗合谋隔离**：基于 RCR-CP-ABE 绑定主体身份的向量 $\mathbf{o}_i$，设计严格满足“各自不满足策略、属性并集满足策略、实际解密仍无法恢复载荷”的抗合谋对照实验。
4. **互不重叠的分段计时与两层基准**：先固定策略、数据块和工具序列测纯密码与服务开销，再跑真实大模型问答报告端到端 P50、P95、失败率与工具调用次数，所有分段耗时严格互斥、加总不重复。

---

## 2. 总体系统架构与技术栈定盘

### 2.1 四服务协同拓扑

系统采用**四服务 + 三存储**架构，全部绑定 `127.0.0.1`，容器中间件统一由 Apple `container` CLI 管理。**AES-256-GCM 数据加解密统一由 Go 网关执行，Python 密码服务仅负责纯 ABE 密钥封装/解封装（KEM）、策略矩阵计算与密码基准评测，不接触业务明文。**

```mermaid
flowchart TB
    Browser["前端工作台 Vue 3 + Three.js + ECharts (127.0.0.1:5175)"]

    subgraph CoreServices["应用与密码服务层"]
        GoAPI["Go 工业数据与安全治理网关 Gin + AES-256-GCM (127.0.0.1:8092)"]
        AgentSvc["Node.js 三智能体运行时 Pi Agent Core + MCP (127.0.0.1:8093)"]
        CryptoSvc["Python 纯 ABE 密码计算服务 FastAPI (127.0.0.1:8094)"]
    end

    subgraph Agents["三智能体最小权限编排 (Phase 3 扩展)"]
        Coord["主控 Agent (coordinator) - 仅读脱敏 catalog"]
        DataA["数据 Agent (data) - telemetry 属性私钥"]
        MaintA["运维 Agent (maintenance) - knowledge 属性私钥"]
    end

    subgraph Storage["持久化存储层 (Apple container)"]
        PG[("PostgreSQL: users / sessions / tasks / keys / policies / audit_logs")]
        Mongo[("MongoDB: telemetry_envelopes / alarm_envelopes / knowledge_envelopes")]
        MinIO[("MinIO: AES-GCM 加密运维手册对象")]
    end

    LLM["百炼 LLM API (qwen-flash) - 仅接收已授权统计摘要"]

    Browser -- "/api/thesis/* & /api/security/*" --> GoAPI
    Browser -- "/api/agent/* (HTTP + Bearer SSE)" --> AgentSvc

    AgentSvc --> Coord
    Coord -- "委派取数" --> DataA
    Coord -- "委派知识分析" --> MaintA
    Coord -. "OpenAI-Compatible" .-> LLM
    DataA -. "轻量推理" .-> LLM
    MaintA -. "知识整合" .-> LLM

    Coord -- "Bearer + 签名委派凭证 (role=coordinator)" --> GoAPI
    DataA -- "MCP stdio + 签名委派凭证 (role=data)" --> GoAPI
    MaintA -- "MCP stdio + 签名委派凭证 (role=maintenance)" --> GoAPI

    GoAPI -- "纯 ABE: Setup / Extract / Encaps(DEK) / Decaps(DEK)" --> CryptoSvc
    GoAPI --> PG
    GoAPI --> Mongo
    GoAPI --> MinIO
    AgentSvc --> PG
```

### 2.2 技术栈选型与任务书差异说明

| 层次 | 选型 | 说明与对齐状态 |
| :--- | :--- | :--- |
| **前端工作台** | Vue 3 + TypeScript + Element Plus + ECharts + Three.js | 与任务书一致；复用现有三维产线、单机孪生与 AI 对话工作台，新增 `/security` 与 `/audit-bench` |
| **工业数据与安全网关** | Go 1.24 + Gin + JWT + `crypto/aes`（AES-256-GCM）+ `pgx` + MongoDB Driver + MinIO Go SDK | 与任务书一致；统一执行身份与委派校验、AES-256-GCM 加解密、信封读写、审计写入与互斥分段打点 |
| **智能体运行时** | Node.js 22 + `Pi Agent Core 0.87.1` + MCP SDK（stdio） | **任务书选型调整**：当前已跑通连续会话、思考控制、证据防幻觉核验与 20 项回归测试，保留复用可把主要精力集中在格 CP-ABE 核心与评测实验上 |
| **密码计算服务** | Python 3.11 + FastAPI + NumPy + Charm-Crypto v0.63（对照实验） | 与任务书一致；执行 RCR-CP-ABE 与双线性对照组的 DEK 封装、解封装和密码基准，不接收业务明文 |
| **存储引擎** | PostgreSQL + MongoDB + MinIO（Apple `container`） | 与任务书一致；PG 管强一致关系与审计表，MongoDB 存结构化密文信封，MinIO 存加密文档对象；不额外引入 Redis / MQTT / Milvus |

### 2.3 数据存储分工

| 存储系统 | 集合 / 表 / 桶 | 存储形态 | 明文边界 |
| :--- | :--- | :--- | :--- |
| **PostgreSQL** (`industrial_thesis`) | `users`、`agent_conversations`、`agent_tasks`、`abe_system_params`、`abe_subject_keys`、`abe_policies`、`access_audit_logs`、`benchmark_runs` | 关系表 + JSONB | 不存原始时序全量点与未授权密文；`agent_tasks` 定位为**按账号隔离的已授权会话结果区**（详见 §3.1） |
| **MongoDB** (`industrial_vault`) | `telemetry_envelopes`、`alarm_envelopes`、`knowledge_envelopes` + 独立隔离集合 `sandbox_envelopes` | 密文信封文档 | 仅保留定位索引（`deviceCode`、`day`、`policyId`、`envelopeId`），载荷全为 AES-256-GCM 密文 |
| **MinIO** (`industrial-docs`) | 分级运维手册 `.enc` 对象 + 独立前缀 `sandbox/` | 加密二进制对象 | 仅存 AES-256-GCM 密文体，DEK 由 ABE 封装于对应信封头 |

---

## 3. 密码学核心架构与安全边界

### 3.1 信任域模型、智能体身份绑定与明文出口收口

#### 五个逻辑安全边界
1. **Data Owner（入库加密端）**：入库时，Go 为每个资源块生成 32 字节随机 DEK，用 AES-256-GCM 加密业务载荷，调用 Python 密码服务封装 DEK，再写入密文信封。AAD 绑定资源类型、设备或文档标识、日期或章节、策略和参数档位。读取时根据请求目标与可信资源配置重新构造 AAD。明文与 DEK 的使用限制在当前请求，日志、审计与缓存均省略这些字段。
2. **Attribute Authority（属性权威，位于 `crypto-service` 受保护状态）**：唯一持有主私钥 $msk = T$，仅用于 `Extract` 签发属性私钥 $sk_i$；正常查询链路严禁使用 $msk$。
3. **Ciphertext Store（MongoDB + MinIO）**：只存密文信封与定位索引；即使存储层泄露，无匹配 $sk_i$ 无法恢复业务明文。
4. **Go 网关 + 受信任委派身份校验**：
   - **禁止裸信请求头 `X-Agent-Role`**：`agent-service` 在派生 MCP 工具进程或调用 Go 接口时，必须同时传递：① 当前用户的登录 JWT（`Authorization: Bearer <userJwt>`），以及 ② 由 `agent-service` 使用与 Go 共享的服务间密钥签发的短时效 **委派断言令牌（`X-Agent-Delegation`，HMAC-SHA256 签名，绑定 `username + taskId + agentRole + exp`）**。
   - Go 网关先验签 `userJwt` 与 `X-Agent-Delegation` 并核对两者 `username` 一致，再由服务端严格映射出唯一私钥句柄 `keyId = lookup(paramsId, username, agentRole)`，客户端及模型提示词均无法伪造或切换角色。
5. **沙箱隔离的攻防演示边界**：`POST /api/security/verify-access` 仅允许操作带有 `is_sandbox = true` 标记的**隔离实验密文（`sandbox_envelopes`）与隔离实验私钥**，绝不允许对生产业务密文或真实用户私钥进行任意指定解密，避免演示接口本身沦为越权旁路。

#### 既有代码明文出口与外发数据边界（显式收口）

| 路径 / 组件 | 当前代码风险 | 优化后安全边界与处理规则 |
| :--- | :--- | :--- |
| **`GET /api/thesis/overview`**（[routes.go:122](file:///Users/gao/Downloads/个人项目/毕设/工业运维平台/backend/router/thesis/routes.go#L122)） | 直接返回 `devices[].latest` 读数与 `alerts` 告警值 | ① 人类前端页面调用时，Go 必须凭 `user#human` 私钥解密最近 1 天授权时序信封与告警信封后动态拼装，不再读内存明文；② 为 `coordinator` 主控 Agent 提供独立脱敏接口 **`GET /api/thesis/catalog`**，仅返回设备编码、名称、工段、指标元数据与时间窗，**绝不返回 `latest` 读数与告警具体数值** |
| **PG `agent_tasks.document`**（[store.ts:139](file:///Users/gao/Downloads/个人项目/毕设/工业运维平台/agent-service/src/store.ts#L139)） | 将整轮 `events`、`evidence`（含抽样曲线与统计）明文写入 PostgreSQL JSONB | ① 明确分类为“**按账号严格隔离的已授权分析结果区**”（未通过 ABE 解密的数据永远不会进入 `evidence`）；② 限制入库 `evidence` 仅存聚合统计与≤60点抽样摘要，严禁写入完整原始时序块或文档全文；③ 主控仅接收统计摘要与授权切片摘要，并在威胁模型中明示 PG 属于受控可信应用数据库 |
| **外部大模型 API（百炼 `qwen-flash`）** | 工具返回值与对话历史需发送给云端推理接口 | 在系统威胁模型中明确声明：**外发边界严格限定为已通过当前主体 ABE 解密的最小必要统计摘要与授权知识切片**；未经解密或解密失败的密文仅传递 `envelopeId` 与“无权限访问”状态码，原始密文体与越权数据绝不外发至云端模型 |
| **Go vs Python AES-GCM 归属** | 原版文档时序图与接口表存在矛盾 | **全系统统一由 Go 网关执行 AES-256-GCM 加解密**；Python `crypto-service` 仅输入/输出 32 字节 $\text{DEK}$ 与 ABE 密文，绝不触碰业务明文载荷 |

### 3.2 RCR-CP-ABE 复现范围与参数核对设计

本系统按导师/参考论文《环上抗合谋密文策略属性基加密（RCR-CP-ABE）》第 2、5、6 节实现核心算法原型，定义在分圆多项式环 $R_q = \mathbb{Z}_q[x]/\langle x^n + 1 \rangle$（$n$ 为 2 的幂）上：

#### 算法组件映射
1. **格陷门与原像采样**：实现论文算法 1 `TrapGen`（基于 G-格 gadget 向量）、算法 2 `SamplePre` 与算法 3 `SampleLeft`，给定拼接向量 $\mathbf{a}_{ij} = (\mathbf{a} \| \mathbf{g} + H(\text{att}_j)\mathbf{b})$ 与陷门 $T$，采样短向量 $\mathbf{d}_{ij}$ 满足 $\mathbf{a}_{ij}\mathbf{d}_{ij} = u + \mathbf{c}\mathbf{o}_i \pmod q$。
2. **小策略矩阵 `SPMGen`（论文算法 4）**：将含 `AND` / `OR` 的单调布尔策略解析为策略二叉树，递归生成仅含 $\{-1, 0, 1\}$ 的稀疏策略矩阵 $\mathbf{W} \in \mathbb{Z}^{k \times l}$ 及行属性映射 $\rho$。解密时选取满秩候选子矩阵 $\mathbf{W}^*$，利用定理 9 的性质 $|(\mathbf{W}^*)^{-1}| = \pm 1$ 与 $(\mathbf{W}^*)^{-1}_1 = (1, 1, \dots, 1)$，将秘密重构简化为直接求和 $\sum_{j=1}^t w_j$，避免重构系数放大格噪声。
3. **四项核心算法（论文 §6.3）**：
   - `Setup(n, q, σ, U) → (pk, msk)`：生成 $pk = (\mathbf{a}, \mathbf{b}, \mathbf{c}, \mathbf{g}, u)$，$msk = T$。
   - `Extract(pk, msk, subject_id, S) → sk_i`：为主体 $i$ 分配独立抗合谋向量 $\mathbf{o}_i$ 并通过 `SampleLeft` 为每个 $\text{att}_j \in S$ 生成 $\mathbf{d}_{ij}$，输出 $sk_i = (S, \mathbf{o}_i, \{\mathbf{d}_{ij}\}_{\text{att}_j \in S})$。
   - `Encaps(pk, policy_expr, dek_32B) → abe_ct`：将 256-bit AES-GCM $\text{DEK}$ 编码为多项式比特消息 $M \in R_2$。当 $n \ge 256$ 时使用一个多项式，剩余系数补零。当 $n \in \{64,128\}$ 时拆成定长分块，复用策略矩阵，每块独立采样加密随机量和噪声，按固定顺序封装，输出 $C = (c, \mathbf{t}, \{\mathbf{z}_j\}_{j=1}^k, \mathbf{W}, \rho)$。
   - `Decaps(abe_ct, subject_id, sk_i) → dek_32B | ⊥`：策略不满足直接返回 `⊥`（`POLICY_NOT_SATISFIED`）；满足时计算 $w_j = \mathbf{z}_j \mathbf{d}_{ij}$、$c' = \sum_{j=1}^t w_j - \mathbf{t}\mathbf{o}_i$、$r = c - c'$，按距 $0$ 或 $\lfloor q/2 \rfloor$ 判决恢复 $\text{DEK}$ 并返回 Go 网关。

#### 参数筛选、正确性验收与结果表述

1. **初始配置。** 先固定 $n=256$，依次尝试 $k=24,28,32,40$，每档设置 $q=2^k$、$m=2+k$。数值参考实现使用 Python 任意精度整数做模环计算。NumPy 加速版须先通过同一批环运算向量的逐项对照，再进入计时实验。陷门采样按算法 1–3 和论文所引采样器的分布及下界条件实现。算法 3 的求解语句按离散高斯原像采样规格实现，验收同时核对分布来源与短范数。逐档保存 $\sigma$、$\xi$ 及加密噪声配置。测试随机性可复现，接口实际签发和加密使用系统随机源。
2. **先筛均匀参考组。** 每档验证陷门关系、短原像的等式和范数条件，以及策略矩阵重构是否与布尔策略一致。对授权场景跑 100 次端到端试验，单属性、纯 AND、纯 OR 和混合策略各 25 次，使用 10 次独立 Setup，记录每个试验中明文恢复结果及式 (23) 的最大中心化系数绝对值。首个同时满足「100 次均恢复完整 32 字节 DEK、所有授权样本的系数均小于 $\lfloor q/4\rfloor$」的档位进入系统联调。
3. **参考组未通过时执行三元分支。** 固定主体向量的各环系数独立等概率取 $\{-1,0,1\}$，保持其余算法结构和测试矩阵，按相同档位顺序重跑。独立记录为 `rcr_short_ternary`，通过同一正确性门槛才接入实验系统，并在密文参数元数据与论文中标注采样差异。两组均未通过时，保留失败样本并按首个失败的原语定位修复，同时推进 Go 信封、接口契约和对照组测试。真实联调和性能统计只接纳通过门槛的格参数。
4. **明确结论范围。** 正确性门槛衡量所选参数的实测表现。引用论文定理 10 时写明选择性安全模型、参数及困难性假设。论文算法 1 使用二幂模数，安全分析中的引理 2 有素数等条件，因此两组实验分别报告自身的正确性、噪声余量、策略拒绝、合谋测试与性能表现。Go 按 AES-GCM 认证结果决定是否输出业务明文，认证失败归为 `DENY_GCM_AUTH`，受控合谋实验另记实验结果。

### 3.3 双线性对 CP-ABE 对照引擎

| 规范项 | 实施口径 |
| :--- | :--- |
| **方案与依赖** | 引擎标识 `pairing_bsw07`，使用 [Charm-Crypto v0.63 的 CPabe_BSW07](https://github.com/JHUISI/charm/blob/v0.63/charm/schemes/abenc/abenc_bsw07.py)，固定 [PBC 0.5.14 后端](https://github.com/JHUISI/charm/blob/v0.63/INSTALL)和 SS512 曲线。SS512 仅用于历史性能基线。 |
| **策略语义** | 两套引擎使用同一业务策略、密钥属性和授权真值表。格方案用小策略矩阵，BSW07 用访问树，属性标签从统一表映射为 `A001` 格式。 |
| **相同的外层流程** | 两套引擎共用 Go 的业务数据 AES-256-GCM、存储接口、MCP 工具及审计。BSW07 端按策略保护随机目标群元素，通过 HKDF-SHA256 派生包裹密钥，并用 AES-256-GCM 包裹 Go 提供的同一个 32 字节 DEK。分别记录配对算法耗时与基线适配层耗时，业务链路总耗时包含两者。 |
| **体积口径** | 统计公钥、属性密钥和封装对象的二进制长度，含共同约定的策略元数据。群元素使用库序列化，格多项式按固定系数位宽打包。外层业务密文及 Base64 传输长度单独统计。 |

### 3.4 混合信封加密粒度与数据结构

为避免 16,128 个采样点逐点执行 ABE 解密引发不可接受的延迟，系统按业务查询自然边界做粗粒度分块信封：

| 资源类型 | 存储位置 | 加密分块粒度 | 全量块数 | 单次典型查询 ABE 解封装次数 |
| :--- | :--- | :--- | :--- | :--- |
| 设备历史时序 | MongoDB `telemetry_envelopes` | **设备 × 自然日（UTC+8，约 288 点/块）** | 8 台 × 8 自然日 = 64 块 | 1～8 次（查 24h 仅 1～2 次） |
| 历史告警记录 | MongoDB `alarm_envelopes` | **设备维度告警包** | 8 份 | 1 次/设备 |
| 运维知识手册 | MinIO `industrial-docs` + MongoDB `knowledge_envelopes` | **文档 / 章节密级切片** | 6 份文档（18～24 切片） | 2～4 次（仅解密 Top-K 命中切片） |

#### 统一密文信封结构（`CiphertextEnvelope`）

```json
{
  "envelopeId": "env_tel_RHF-01_2026-11-08",
  "isSandbox": false,
  "resourceType": "telemetry_day",
  "resourceRef": { "deviceCode": "RHF-01", "day": "2026-11-08" },
  "scheme": "lattice_rcr_cpabe",
  "paramsId": "rcr_reference_n256_q24_v1",
  "policyId": "pol_telemetry_rhf01",
  "policyExpr": "((agent:human OR agent:data) AND scope:telemetry) AND (area:all OR area:heating OR device:RHF-01)",
  "abeCiphertext": {
    "spmRows": 6,
    "spmCols": 3,
    "rawByteSize": 49152,
    "serialization": "packed_ring_le_v1",
    "payloadB64": "<packed ABE ciphertext>"
  },
  "symmetric": {
    "alg": "AES-256-GCM",
    "ivB64": "<12-byte nonce>",
    "tagB64": "<16-byte auth tag>",
    "aad": "telemetry_day|RHF-01|2026-11-08|pol_telemetry_rhf01|rcr_reference_n256_q24_v1",
    "ciphertextB64": "<AES-GCM ciphertext for MongoDB payload>",
    "minioObjectKey": null
  },
  "createdAt": "2026-11-19T12:00:00+08:00"
}
```

---

## 4. 双维属性模型与三智能体最小权限协同

### 4.1 统一属性全集 $U$ 与主体私钥矩阵

属性空间分为**用户身份维**与**主体/智能体能力维**，在 Phase 1 最小垂直切片阶段即一步到位采用 `(username, agent_role)` 复合主体主键，避免 Phase 3 扩展三智能体时返工：

- **用户身份维**：
  - 角色：`role:admin`、`role:operator`、`role:viewer`
  - 工段：`area:all`、`area:heating`、`area:flue`、`area:rolling`、`area:cooling`
  - 设备：`device:RHF-01`、`device:RHF-02`、`device:IDF-01`、`device:IDF-02`、`device:RLT-01`、`device:RM-01`、`device:FM-01`、`device:CLP-01`
  - 密级：`clearance:L1`（常规巡检）、`clearance:L2`（工艺机理与联锁）、`clearance:L3`（涉密工艺配方与事故复盘）
- **主体/智能体能力维**：
  - 主体形态：`agent:human`、`agent:coordinator`、`agent:data`、`agent:maintenance`
  - 数据域：`scope:metadata`、`scope:telemetry`、`scope:alarms`、`scope:knowledge`

#### 业务主体属性私钥矩阵

| 主体标识 $i$ | 颁发的属性集 $S_i$ | 可解密范围 | 密码学上不可解密范围 |
| :--- | :--- | :--- | :--- |
| `operator#human` | `{role:operator, area:all, clearance:L1, clearance:L2, agent:human, scope:telemetry, scope:alarms, scope:knowledge}` | 前端页面可见全产线 8 台设备时序、告警与 L1/L2 文档 | L3 涉密档案 |
| `viewer#human` | `{role:viewer, device:RHF-02, clearance:L1, agent:human, scope:telemetry, scope:alarms, scope:knowledge}` | 前端页面仅可见 `RHF-02` 时序、告警与 L1 文档 | 其余 7 台设备密文、L2/L3 文档 |
| `operator#coordinator` | `{role:operator, agent:coordinator, scope:metadata}` | 仅访问脱敏 `/catalog` | 全部业务密文信封 |
| `operator#data` | `{role:operator, area:all, agent:data, scope:telemetry, scope:alarms}` | 全部 8 台设备时序块与告警密文 | 全部 `scope:knowledge` 知识文档密文 |
| `operator#maintenance` | `{role:operator, clearance:L1, clearance:L2, agent:maintenance, scope:knowledge}` | L1/L2 级运维规程与故障机理手册 | 全部时序密文块、L3 涉密文档 |
| `viewer#data` | `{role:viewer, device:RHF-02, agent:data, scope:telemetry, scope:alarms}` | 仅 `RHF-02` 时序块与告警密文 | 其余 7 台设备密文、全部知识文档密文 |
| `viewer#maintenance` | `{role:viewer, clearance:L1, agent:maintenance, scope:knowledge}` | 仅 L1 常规巡检手册 | L2/L3 手册、全部时序密文块 |
| `admin#maintenance` | `{role:admin, role:operator, clearance:L1, clearance:L2, clearance:L3, agent:maintenance, scope:knowledge}` | L1/L2/L3 全部运维文档 | 全部时序密文块（须由 `admin#data` 解密） |

#### 典型访问策略
- **`RHF-01` 时序块**：`((agent:human OR agent:data) AND scope:telemetry) AND (area:all OR area:heating OR device:RHF-01)`
- **`RHF-02` 时序块**：`((agent:human OR agent:data) AND scope:telemetry) AND (area:all OR device:RHF-02)`
- **L1 常规巡检手册**：`((agent:human OR agent:maintenance) AND scope:knowledge) AND (clearance:L1 OR clearance:L2 OR clearance:L3)`
- **L2 烟气联锁与热工诊断手册**：`((agent:human OR agent:maintenance) AND scope:knowledge) AND (clearance:L2 OR clearance:L3)`
- **L3 涉密控冷配方与事故复盘**：`((agent:human OR agent:maintenance) AND scope:knowledge) AND (role:admin AND clearance:L3)`

### 4.2 三智能体职责划分（Phase 3 扩展，平滑承接现有 20 项回归测试）

1. **主控调度 Agent (`coordinator`)**：仅持有脱敏 `get_catalog`、`consult_data`、`consult_maintenance`（移除当前直连数据与 `search_knowledge` 的越界能力）；负责理解意图、会话记忆与 `completionIssues` 终稿引用/相关系数核验。
2. **数据 Agent (`data`)**：通过绑定 `role=data` 委派断言的独立 MCP 会话持有 `query_alarms`、`query_metric_history`、`compare_metrics`；承接 `evidence-policy.ts` 的时间窗防双偏移锁定（`scopedQueryArgs`）、单点趋势拦截与缺失通道补查；固定采用轻量推理档位压低额外委派耗时。
3. **运维知识 Agent (`maintenance`)**：通过绑定 `role=maintenance` 委派断言的独立 MCP 会话仅持有 `search_knowledge`；延续 `maintenance.ts` 白名单统计摘要输入隔离，阻断间接 Prompt 注入。

### 4.3 端到端加密访问与越权拦截时序流（Go 统一执行 AES-256-GCM）

```mermaid
sequenceDiagram
    actor User as 用户 (operator / viewer)
    participant Coord as 主控 Agent (coordinator)
    participant DataA as 数据 Agent (data)
    participant MaintA as 运维 Agent (maintenance)
    participant Go as Go 安全网关 + AES-GCM (:8092)
    participant Vault as MongoDB / MinIO (密文态)
    participant Crypto as Python 纯 ABE 服务 (:8094)

    User->>Coord: 提问: 分析 RHF-01 炉温越限与 IDF-01 转速关联及排查步骤
    Coord->>Go: GET /api/thesis/catalog (Bearer + 签名委派凭证 role=coordinator)
    Go-->>Coord: 仅返回脱敏设备目录与时间窗 (不含读数与告警值)

    Coord->>DataA: consult_data(目标设备、指标、时间窗)
    DataA->>Go: MCP query_metric_history / compare_metrics (Bearer + 签名委派凭证 role=data)
    Go->>Go: 验签 JWT + 委派断言 -> 绑定主体私钥句柄 keyId(user, data)
    Go->>Vault: 读取对应日期 CiphertextEnvelope (计 storageMs)
    Go->>Crypto: POST /crypto/decaps (paramsId, keyId, abeCiphertext)
    alt 属性满足策略 (如 operator#data)
        Crypto-->>Go: 返回 32B DEK + abeAlgoMs (计 abeDecMs)
        Go->>Go: 本地 AES-256-GCM 解密校验 AAD/Tag (计 aesDecMs) + 写审计(ALLOW)
        Go-->>DataA: 返回授权统计结果 + cryptoTrace
    else 属性不满足策略 (如 viewer#data 请求 RHF-01)
        Crypto-->>Go: 返回 POLICY_NOT_SATISFIED (⊥)
        Go->>Go: 写审计(DENY_POLICY)
        Go-->>DataA: 403 密码学解密失败 (附信封 ID 与策略摘要，无明文外泄)
    end
    DataA-->>Coord: 返回结构化数据证据 [E1][E2]

    Coord->>MaintA: consult_maintenance(focus, 白名单统计摘要[E1][E2])
    MaintA->>Go: MCP search_knowledge (Bearer + 签名委派凭证 role=maintenance)
    Go->>Vault: 脱敏索引召回 Top-K 候选加密切片 (计 storageMs)
    Go->>Crypto: POST /crypto/decaps (keyId(user, maintenance), chunkAbeCt)
    Crypto-->>Go: 授权切片返回 DEK，越密级切片返回 ⊥
    Go->>Go: 授权切片本地 AES-256-GCM 解密 (计 aesDecMs) + 写审计
    Go-->>MaintA: 返回已解密片段 + 来源章节 + 被拒密级计数
    MaintA-->>Coord: 返回机理分析与排查步骤 [E3]

    Coord->>Coord: completionIssues 终稿核验 (引用与相关系数校验)
    Coord-->>User: SSE 流式输出最终报告 + 解密凭证与互斥分段耗时卡片
```

### 4.4 分级加密 RAG 知识库设计（Phase 3）

- 语料扩充为 6 份热轧运维文档（`L1` 2 份、`L2` 3 份、`L3` 1 份），切分为 18～24 个章节切片，原文 AES-256-GCM 加密后存于 MinIO / MongoDB；
- **先索引后解密（Index-Then-Decrypt）**：脱敏索引仅存设备代码、非敏感主题词项与轻量向量（内存缓存消除扫盘 IO）；检索召回 Top-4 候选信封后，逐切片以 `user#maintenance` 属性私钥经 ABE + AES-GCM 解密，授权切片送入模型，越级切片解密失败并在证据中明确提示“部分候选内容不可访问”。

---

## 5. 存量收口与新增核心模块设计

### 5.1 存量技术债收口清单

| 归属 | 问题 | 收口方式 |
| :--- | :--- | :--- |
| **Go 后端** | `Metric` 缺少 `direction` 导致前端与 Agent 各自猜测阈值方向 | `Metric` 新增 `direction`（`"above" \| "below"`）与 `severity`，前端与 Agent 统一消费 |
| **Go 后端** | JWT 密钥进程重启随机失效；缺优雅停机与登录限流 | 支持读取持久化 `THESIS_JWT_SECRET`；增加 `SIGINT/SIGTERM` 优雅停机与 `/login` 速率限制 |
| **Agent 服务** | [server.ts:134](file:///Users/gao/Downloads/个人项目/毕设/工业运维平台/agent-service/src/server.ts#L134) 对非思考模型无条件报 400；PG 闪断不自愈 | 仅在显式请求不支持的思考档位时降级/提示；`TaskStore` 增加断连重连恢复 |
| **前端架构** | 首页 3D 回放与 `/replay` 重叠；Token 半迁移；13 个零引用旧依赖 | 明确“总览 = 3D 空间态势巡览”“回放 = 2D 联锁与双通道示波”；统一 `workbench.css` Token；清理零引用旧依赖 |

### 5.2 新增模块 ①：加密与凭证管理（`/security`）

1. **系统参数与策略矩阵**：展示激活引擎、已确认参数档位、公钥字节数、业务访问策略列表，点击策略实时展示策略二叉树与 `SPMGen` 小策略矩阵 $\mathbf{W} \in \{-1, 0, 1\}^{k \times l}$。
2. **主体属性私钥管理**：按 `(username, agent_role)` 展示属性集 $S_i$、私钥原始字节数、主体标识摘要与签发耗时。
3. **沙箱密文浏览与四场景攻防演示台（严格隔离在 `sandbox_*` 数据与实验私钥内）**：
   - **真实密文检视**：展示沙箱密文信封的策略头、ABE 密文摘要与 AES-GCM 密文摘要。验收同时直接检查密文仓字段和内容。
   - **场景 A（合法解密）**：实验私钥满足目标策略 $\Pi_{\text{exp}}$ → ABE 解封装得到正确 $\text{DEK}$ → Go 本地 AES-256-GCM 验证通过并输出明文摘要。
   - **场景 B（跨用户越权）**：`sandbox_viewer_data`（仅含 `device:RHF-02`）强取 `RHF-01` 真实密文信封 → 策略不满足，返回 `⊥`（`DENY_POLICY`）。
   - **场景 C（跨智能体越权）**：`sandbox_op_maint` 强取时序密文 / `sandbox_op_data` 强取 L2 知识密文 → 策略不满足，返回 `⊥`（`DENY_POLICY`）。
   - **场景 D（严格抗合谋验证——独立双实验密钥）**：
     - **目标策略**：$\Pi_{\text{exp}} = \text{agent:data} \land \text{scope:telemetry} \land \text{device:RHF-01}$
     - **实验私钥 A（`sandbox_colluder_cap`，主体 $i_A$，随机向量 $\mathbf{o}_A$）**：属性集 $S_A = \{\text{agent:data}, \text{scope:telemetry}\}$
     - **实验私钥 B（`sandbox_colluder_dev`，主体 $i_B$，随机向量 $\mathbf{o}_B$）**：属性集 $S_B = \{\text{device:RHF-01}\}$
     - **三段严格验收条件**：
       1. 单独验证：$S_A \not\models \Pi_{\text{exp}}$ 且 $S_B \not\models \Pi_{\text{exp}}$，两把密钥各自调用均在策略检查阶段被拒绝（区分普通策略拒绝）；
       2. 并集验证：前端与审计明确展示 $S_A \cup S_B = \{\text{agent:data}, \text{scope:telemetry}, \text{device:RHF-01}\} \models \Pi_{\text{exp}}$，属性拼合后已满足访问策略；
       3. 密码运算验证：在密码层跳过策略拒绝并强行将私钥 A 的 $\{\mathbf{d}_{A,\text{agent:data}}, \mathbf{d}_{A,\text{scope:telemetry}}\}$ 与私钥 B 的 $\{\mathbf{d}_{B,\text{device:RHF-01}}\}$ 拼接代入 RCR-CP-ABE 解密公式；由于 $\mathbf{o}_A \neq \mathbf{o}_B$，干扰项 $\mathbf{c}\mathbf{o}_i$ 无法消去，无法恢复有效 $\text{DEK}$，Go 侧 AES-256-GCM **认证失败并拒绝输出明文**，记为 `DENY_COLLUSION`。

### 5.3 新增模块 ②：访问审计与性能评测（`/audit-bench`）

1. **访问审计台账**：按时间、主体、智能体角色、资源、方案、判定（`ALLOW` / `DENY_POLICY` / `DENY_COLLUSION` / `DENY_GCM_AUTH`）及互斥分段耗时分页检索与 CSV 导出。
2. **两层可复跑基准实验台（直接产出论文图表与数据表）**：
   - **第一层：确定性密码与服务微基准（无 LLM 随机干扰）**
     - 每组预热 10 次、测量 100 次，记录硬件、依赖版本、配置、授权行数和成功／失败次数。分别执行格维度、属性数、访问策略三组单变量实验，以及两套引擎的同场景对照：
       - **格维度**使用 $n \in \{64,128,256,512\}$，沿同一 $k$ 候选序列选取共同通过正确性门槛的模数。若有档位无法采用共同模数，单列该档位的参数和结果。
       - **属性数量**使用 $|S| \in \{2,4,8,12,16\}$，保持 $n$、模数和策略固定，固定授权策略 $A\land B$，使用无关属性补足数量。
       - **访问策略**固定 $n=256$、同一模数、4 个策略叶子与同一授权属性集，分别使用 $A\land B\land C\land D$、$A\lor B\lor C\lor D$、$(A\land B)\lor(C\land D)$。记录实际使用的重构行数。
     - 各组统一输出：
       - `Setup / Extract / Encaps / Decaps` 平均耗时、P50、P95；
       - `pk / sk / abeCt` 原始二进制字节大小；
       - 固定脚本回放 MCP 工具调用时的服务层总耗时。
   - **第二层：真实大模型智能体端到端基准**
     - 使用单设备趋势、双设备比较、资料检索三类固定问题，每类每引擎运行 30 次，交替执行两套引擎，固定模型、思考档位、用户属性和数据窗口，分别以 `lattice_rcr_cpabe` 与 `pairing_bsw07` 驱动真实百炼 LLM 问答，统计端到端 **P50、P95、任务失败率、平均工具调用次数**，并展示密码开销在端到端总耗时中的占比。
   - **严格互不重叠的分段计时口径（杜绝重复计入）**：
     - $T_{\text{llm}}$：智能体向百炼大模型发请求并接收流式响应的净耗时；
     - $T_{\text{mcp\_transport}} = T_{\text{mcp\_client\_rtt}} - T_{\text{go\_handler}}$：MCP stdio 与本地 HTTP 传输净开销（已扣除 Go 服务端执行时间，避免重复计入）；
     - $T_{\text{storage}}$：Go 读写 MongoDB / MinIO 的净耗时；
     - $T_{\text{abe\_dec}}$：Go 调用 Python `crypto-service` 执行 ABE 解封装耗时（同步拆记纯算法耗时 `abeAlgoMs` 与本地 RPC 差值 `abeRpcMs`）；
     - $T_{\text{aes\_dec}}$：Go 本地执行 AES-256-GCM 解密校验的净耗时；
     - $T_{\text{other}} = T_{\text{total}} - (T_{\text{llm}} + T_{\text{mcp\_transport}} + T_{\text{storage}} + T_{\text{abe\_dec}} + T_{\text{aes\_dec}})$：编排、策略检查、证据核验与审计落库等其余净耗时。

---

## 6. 核心接口契约与数据模型

### 6.1 Python FastAPI 纯 ABE 密码服务（`crypto-service`，`127.0.0.1:8094`）

仅监听回环地址，通过 `X-Internal-Crypto-Key` 仅接受 Go 网关调用，**不接收、不返回任何业务明文**：

| 方法 | 路径 | 输入 | 输出 |
| :--- | :--- | :--- | :--- |
| `GET` | `/healthz` | 无 | 状态、已启用引擎、曲线与密码库精确版本信息 |
| `POST` | `/crypto/setup` | `{ scheme, params, universe }` | `{ paramsId, scheme, curveOrRing, libVersion, serialization, pkBytes, setupMs }` |
| `POST` | `/crypto/extract` | `{ paramsId, subjectId, attributes: string[], isSandbox }` | `{ keyId, subjectId, attributes, skBytes, oHash, extractMs }` |
| `POST` | `/crypto/spm-preview` | `{ policyExpr }` | `{ ast, matrix: number[][], rowAttrs: string[], rows, cols }` |
| `POST` | `/crypto/encaps` | `{ paramsId, policyExpr, dekB64 }` | `{ abeCiphertext, abeCtBytes, abeEncMs }` |
| `POST` | `/crypto/decaps` | `{ paramsId, keyId, abeCiphertext }` | `{ ok, reason?, dekB64?, abeAlgoMs }` |
| `POST` | `/crypto/decaps-collusion-test` | `{ paramsId, keyIdA, keyIdB, abeCiphertext }`（仅限 `isSandbox=true`） | `{ policySatisfiedByA, policySatisfiedByB, policySatisfiedByUnion, recoveredDekB64?, abeAlgoMs }` |
| `POST` | `/crypto/benchmark` | `{ mode: 'dimension' \| 'attributes' \| 'compare_pairing', config }` | 含均值/P50/P95、原始字节数与库版本元数据的评测结果 |

### 6.2 Go 工业数据与安全治理网关（`backend`，`127.0.0.1:8092`）

- **业务接口升级**：
  - `GET /api/thesis/catalog`（新增，供主控 Agent 读取脱敏设备列表、指标定义与时间窗，不含 `latest` 与告警值）；
  - `GET /api/thesis/overview`、`GET /api/thesis/devices`：`Metric` 新增 `direction` 与 `severity`；人类工作台访问时由 Go 凭 `user#human` 解密授权密文块拼装；
  - `GET /api/thesis/devices/:code/history`、`GET /api/thesis/alerts`、`POST /api/thesis/knowledge/search`：验签 `Authorization` + 服务端委派断言 `X-Agent-Delegation` → 读密文信封 → 调 Python `/crypto/decaps` 取 DEK → Go 本地 AES-256-GCM 解密 → 写审计表 → 返回业务结果及互斥 `timingTrace`。
- **安全与评测接口**：
  - `GET /api/security/overview`、`GET /api/security/policies`、`POST /api/security/policies/preview`、`GET /api/security/keys`；
  - `GET /api/security/sandbox/envelopes`、`POST /api/security/verify-access`（严格限定在 `is_sandbox = true` 隔离实验密文与实验私钥上执行 A/B/C/D 四场景）；
  - `GET /api/security/audit-logs`（分页查询与 CSV 导出）；
  - `POST /api/security/benchmarks/run`、`GET /api/security/benchmarks`。

### 6.3 Node.js 智能体服务（`agent-service`，`127.0.0.1:8093`）

- 签发并向 MCP 子进程传递短时效 `X-Agent-Delegation` 签名断言（绑定 `username + taskId + agentRole + exp`）；
- `Task.timingBreakdown` 记录严格互不重叠的 `llmMs`、`mcpTransportMs`、`storageMs`、`abeDecMs`（含 `abeAlgoMs` / `abeRpcMs`）、`aesDecMs`、`otherMs`、`totalMs`；
- Phase 3 将 `Actor` 扩展为 `'coordinator' | 'data' | 'maintenance'`。Phase 2 新增管理员专用端到端基准接口 `POST /api/agent/benchmark/run` 输出 P50、P95、失败率与调用次数。

### 6.4 PostgreSQL 新增核心表（`industrial_thesis`）

```sql
CREATE TABLE IF NOT EXISTS abe_system_params (
  id TEXT PRIMARY KEY,
  scheme TEXT NOT NULL CHECK (scheme IN ('lattice_rcr_cpabe', 'pairing_bsw07')),
  params_json JSONB NOT NULL,
  lib_meta_json JSONB NOT NULL,
  pk_size_bytes INTEGER NOT NULL,
  setup_ms DOUBLE PRECISION NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS abe_subject_keys (
  id TEXT PRIMARY KEY,
  params_id TEXT NOT NULL REFERENCES abe_system_params(id),
  username TEXT NOT NULL,
  agent_role TEXT NOT NULL CHECK (agent_role IN ('human', 'coordinator', 'data', 'maintenance', 'sandbox')),
  is_sandbox BOOLEAN NOT NULL DEFAULT FALSE,
  attributes JSONB NOT NULL,
  sk_size_bytes INTEGER NOT NULL,
  collusion_tag_hash TEXT NOT NULL,
  extract_ms DOUBLE PRECISION NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (params_id, username, agent_role, is_sandbox)
);

CREATE TABLE IF NOT EXISTS abe_policies (
  id TEXT PRIMARY KEY,
  is_sandbox BOOLEAN NOT NULL DEFAULT FALSE,
  resource_type TEXT NOT NULL,
  resource_scope TEXT NOT NULL,
  policy_expr TEXT NOT NULL,
  spm_rows INTEGER NOT NULL,
  spm_cols INTEGER NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS access_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  request_id TEXT NOT NULL,
  task_id TEXT NOT NULL DEFAULT '',
  username TEXT NOT NULL,
  agent_role TEXT NOT NULL,
  is_sandbox BOOLEAN NOT NULL DEFAULT FALSE,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  envelope_id TEXT NOT NULL,
  policy_expr TEXT NOT NULL,
  scheme TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('ALLOW', 'DENY_POLICY', 'DENY_COLLUSION', 'DENY_GCM_AUTH', 'DENY_AUTH')),
  go_handler_ms DOUBLE PRECISION NOT NULL DEFAULT 0,
  storage_ms DOUBLE PRECISION NOT NULL DEFAULT 0,
  abe_algo_ms DOUBLE PRECISION NOT NULL DEFAULT 0,
  abe_rpc_ms DOUBLE PRECISION NOT NULL DEFAULT 0,
  aes_dec_ms DOUBLE PRECISION NOT NULL DEFAULT 0,
  detail TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON access_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_actor_decision ON access_audit_logs(username, agent_role, decision);

CREATE TABLE IF NOT EXISTS benchmark_runs (
  id UUID PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES users(username),
  layer TEXT NOT NULL CHECK (layer IN ('crypto_micro', 'agent_e2e')),
  mode TEXT NOT NULL,
  config_json JSONB NOT NULL,
  results_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

---

## 7. 实施路线与验收标准

| 阶段 | 实施文件与任务 | 通过条件 |
| :--- | :--- | :--- |
| **Phase 1A：复现算法** | 在 `crypto-service/` 建立 Python 3.11 项目。先实现 `src/rcr/ring.py` 和 `tests/test_ring.py`，然后完成 `src/rcr/sampling.py`、`src/rcr/policy.py`、`src/rcr/engine.py`。按 §3.2 的固定顺序选择实验参数，保存每档参数、试验结果与噪声余量。 | 在 `crypto-service` 运行 `python -m pytest -q`。环运算、短原像、SPM 重构、DEK 往返、属性拒绝和双实验密钥的合谋用例通过。输出参数筛选结果和可入库的实验配置。 |
| **Phase 1B：单设备密文访问** | 在 `crypto-service/src/api.py` 接入 §6.1 的接口。在 `backend/router/thesis/routes.go` 加入密文读取，Go 服务代码负责 AES-GCM、MongoDB/MinIO 读写及审计。更新 `agent-service/src/bridge.ts` 与 `mcp.ts`，由现有历史、知识工具分别取得 `data`、`maintenance` 限定委派，本阶段复用现有模型编排。数据范围为本地 `RHF-01` 2026-11-08 采样和一份 L2 项目文档。 | 已获授权的 operator 经 MCP 读出该设备 288 个采样点的统计及授权文档摘要，并有 `ALLOW` 审计。viewer 的实验主体拿到同一批密文后，ABE 在相同输入策略下拒绝，记录 `DENY_POLICY`。同一测试还验证标签篡改和密码服务不可用时拒绝返回业务明文。该实验链路仅从密文仓加载选定资源。 |
| **Phase 2：完成论文实验** | 在 `crypto-service/src/pairing_bsw07.py` 接入指定基线，按 §5.3 先跑固定工具序列，再跑真实问答。在前端落实 `/security` 的合法、跨用户、跨智能体、合谋四场景及 `/audit-bench` 的审计和结果导出。初轮对照实验复用 Phase 1B 的数据访问链路。双设备比较的测试语料另加同日 `IDF-01` 的密文块，两组使用相同数据、窗口和策略。 | 产出格维度、属性数、访问策略的独立对比结果，以及格 CP-ABE 与 BSW07 的智能体访问时延。提交原始 CSV/JSON、环境记录、失败率和互斥时延统计。四个实验场景均可复现。 |
| **Phase 3：推广到全产线** | 将 8 台设备跨 8 个自然日的 64 个时序块、7 条告警记录及 6 份分级项目文档加密入库。在 `agent-service/src/runtime.ts` 拆分数据与运维角色，主控改用脱敏目录和委派工具。上线分级检索、权限感知的证据持久化和完整审计。 | 运行总览、时空回放、设备详情和智能体取数均经加密存储路径运行。跨角色数据越权、密文篡改及历史证据重新加载均有回归验证。两套引擎可使用最终链路复跑相同问题集。 |

### 第一轮开发任务

1. 在 `crypto-service/tests/test_ring.py` 写三组确定性用例。验证 $x^{n-1}\cdot x=-1\bmod q$、负系数归约和小规模随机多项式与朴素整数卷积一致。实现 `src/rcr/ring.py` 后以 `python -m pytest -q tests/test_ring.py` 验收。
2. 按 `TrapGen → SamplePre → SampleLeft` 顺序编写实现与对应测试。用固定测试种子逐项检查陷门关系、同余式和范数，保留每个采样器引用的公式或算法编号。先通过这些测试，再接入 `SPMGen` 和四项完整算法。
3. Phase 1B 的信封接口测试可并行。用同一份 2026-11-08 回放数据校验明文输入与授权解密后的点数、时间戳及数值一致。实验 Agent 只拿目录、已授权的统计和 L2 文档摘要。密文库或密码服务不可用时返回明确错误，当前实验数据始终走同一条密文链路。
4. Phase 2 初做基线时先在 Python 3.11 环境验证 BSW07 的合法、拒绝及序列化往返，再开始记录耗时。算法配置、输入清单和测量结果随同一份实验运行记录保存。

每阶段在 `backend/`、`agent-service/`、`frontend/` 分别执行 `go test ./...`、`npm test` 和 `npm run build`，以当前工作分支作为回归基线。
