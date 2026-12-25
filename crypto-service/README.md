# 格 CP-ABE 第一阶段实验

在线 FastAPI 入口为 `rcr.online:app`（加密与解密）和 `rcr.signing:app`（签发），使用 `crypto-service[server]` 依赖组。在线入库、接口与启动见 [Phase 1B 密文切片](../docs/superpowers/plans/2026-12-03-phase1b-online-vault.md)。以下命令用于 Phase 1A 离线复验。

本阶段复现论文算法 1–4 和式 (18)–(23)。Go 管理设备授权和 AES-GCM，Python 通过子进程 stdin/stdout 加密和解密 32 字节 DEK。实验入口读取 RHF-01 在 2026-11-08（UTC+8）的 288 条回放采样，写出密文信封后重新从磁盘加载。每次运行创建独立实验主密钥，进程退出时结束本次实验密钥生命周期。

## 运行

安装 Python 3.11+ 环境并在仓库根目录执行：

```sh
python -m pip install -e './crypto-service[test]'
python -m pytest -c crypto-service/pyproject.toml crypto-service/tests
python -m rcr.screen --seed 20261202 > /tmp/rcr-parameter-screen.json
```

进入 `backend`，用已安装上述包的 Python 执行：

```sh
go run ./cmd/abe-slice -python python -out /tmp/rhf01-2026-11-08.json
```

输出路径需要是新文件。终端报告两类授权主体、三类拒绝主体和独立的 ABE、AES 计时。信封包含紧凑打包的格密文和 Go 认证的 AES-GCM 密文。AES-GCM 的 AAD 绑定参数档位、设备、日期、访问策略与格密文的 SHA-256 摘要。没有采样属性的主体收到 `DENY_POLICY`，密码读路径只使用信封。

## 采样和验证

- `TrapGen` 按论文算法 1 使用 `a=[1,a₁,…]`，故向量修正项的前两行对应 `[v;r]`。`SamplePre` 使用带协方差补偿的高斯扰动、随机离散舍入和按奇偶逐位的二幂 gadget 原像。为补齐论文只给出等式的 `SampleLeft`，先采样右半向量，再将剩余目标交给左半陷门采样。采样采用双精度、有限支撑近似。实现通过等式、短范数与实测噪声核对，尚无侧信道审计或统计距离证明。参考 [Micciancio–Peikert](https://sites.cc.gatech.edu/fac/cpeikert/pubs/efftrap.pdf) 和 [El Bansarkhani–Buchmann](https://eprint.iacr.org/2013/297.pdf)。
- 固定种子实验每档 10 个独立 Setup，各跑单属性、AND、OR、混合策略 25 次。均匀主体向量在四个模数档位均为 0/100，三元主体向量在 `n=256, q=2²⁴` 为 100/100，最大噪声 488,754，门槛 4,194,304。逐条数据见 [参数筛选记录](experiments/2026-12-02-parameter-screen.json)。
- 实际信封使用系统随机源。双主体测试将各自不满足策略的两个独立私钥分量组合，验证属性并集虽能满足策略，但混合分量无法恢复原 DEK。该结果是特定实验的观察，密码学安全性仍取决于完整证明、参数分析及实现审计。

在线运行采用 `rcr_short_ternary_n256_q24`，其中环维度 `n=256`、环向量维度 `m=26`、模数 `q=2²⁴`，主体绑定向量的各系数独立等概率取 −1、0、1。该配置与原论文第 6.3 节的均匀主体向量采样存在差异。原论文第 2.1 节和第 6.5 节引理 2 使用素数模数条件，第 2 页算法 1 使用二幂模数。三元采样、二幂模数、具体维度及高斯采样近似对理论正确性和安全性证明的影响仍需与导师进一步确认。现有数据用于报告工程配置的正确性和性能实验结果，具体安全强度尚待评估。

默认在线公参属性全集包含 74 项（3 项主体类型、10 项设备采样读取、30 项设备普通规程、30 项对应数值规程、1 项通用基础规程）。旧版在线兼容范围包含 21 项，早期固定对照实验使用独立的受限属性范围。签发属性私钥时按主体和用途选择实际获授权的属性子集。

Agent 明文基线在任务文档中持久化 `timingBreakdown`。从创建任务到生成终态快照计时，对重叠区间按存储、解密、MCP、模型顺序只记入一个阶段。MCP 项包含子进程握手及 RPC 往返，其他应用开销计入 `otherMs`。未命中密文切片的任务两项解密字段为零。命中切片时用网关实际计时划分 MCP 往返。终态落库与客户端网络延迟在此口径之外。

## Phase 2A 密码微基准

已验证 macOS arm64、CPython 3.12.12、Charm v0.63（1ff5c05）、PBC 1.0.0、GMP 6.3.0。SS512 作为双线性对历史性能基线。两套引擎在同一个 Python 进程中轮换测量。结果对应各自的实验参数，格方案与配对方案的具体安全强度尚待统一评估。

1. 安装 GMP、PBC 1.0.0 和 OpenSSL 3。另建 Python 3.12 虚拟环境，安装本项目的 `benchmark` 可选依赖。
2. 检出 [Charm v0.63](https://github.com/JHUISI/charm/tree/v0.63)。按上游 Darwin 构建要求提供库路径。使用独立配置构建时，先在该临时源码目录将 `config.dist.py` 复制到 `charm/config.py`，再以 PBC、GMP、OpenSSL 的头文件路径和库路径构建安装。用 `otool -L` 校对 pairing 扩展所链接的 PBC。
3. 在 `crypto-service` 用同一虚拟环境执行以下命令。

```sh
python -m rcr.screen --dimensions --seed 20261203 > /tmp/dimension-screen.json
python -m rcr.benchmark --pbc-version 1.0.0 --out /tmp/phase2a
```

[q=2²⁴ 筛选](experiments/2026-12-03-dimension-screen.json)中四档各 100 次恢复完整 DEK，最大噪声分别为 118112、264578、493381、1031991，均低于 4194304。微基准 20 组各热身 10 次、记录 100 次，2000 个记录均通过外层 AES-GCM 认证。每档报告阶段均值、P50、P95，密钥和密文的二进制长度，以及 BSW07 适配层的 HKDF 与 AES 密钥加密、解密开销。格密文长度含全部分块和策略，配对体积采用 Charm 群元素序列化加 MessagePack。结果见 [JSON](experiments/2026-12-03-microbench.json) 和 [CSV](experiments/2026-12-03-microbench.csv)。

## Phase 2C 智能体端到端对照

### 固定数据访问实验

用现有 Go 回放生成器导出同一批数据，按北京时间的设备自然日切分。六个场景为单机一日（1 块）、双机一日（2 块）、单机七日（8 个自然日块）、全线一日（10 块）、全线七日（80 块）以及指定设备的四节 L2 联锁规程。三组依次为明文、格 CP-ABE 加 AES-GCM、BSW07 加 AES-GCM。每个场景固定主体的授权属性，分复用凭证和首次签发两档，三组轮换执行，分别预热 6 次、记录 30 次。首次签发使用已有系统公参，每次重新签发该场景的主体密钥。

计时从本地读请求开始，覆盖文件读取、密钥签发或复用、ABE 解密数据密钥、AES-GCM 解密业务数据和后续处理。时序处理统计采样数与各通道最大值，规程处理读取已选章节及标题。每次将结构化结果和解密后的完整内容与原始语料逐块核对。签发和解密字段在不适用的场景中留空。相对明文开销以同轮样本相减后计算均值、P50 和 P95。

实验文件在一次运行中重复读取，反映本机文件系统及其缓存下的访问耗时。它测量进程内密码和数据访问开销，HTTP、数据库服务、MCP 及模型推理的耗时在智能体端到端实验中测量。

```sh
fixture=$(mktemp)
trap 'rm -f "$fixture"' EXIT
(cd backend && go run ./cmd/bench-fixture) > "$fixture"
(cd crypto-service && .venv-bsw07/bin/python -m rcr.access_benchmark \
  --fixture "$fixture" --handbook ../agent-service/knowledge/03-l2-furnace-flue-interlock.md \
  --pbc-version 1.0.0 --out experiments/fixed-access)
```

结果存于 [JSON](experiments/fixed-access.json) 与 [CSV](experiments/fixed-access.csv)，可在「审计与性能 → 性能实验 → 固定数据访问」查看和导出。

### 实际模型调用实验


本机保留正常工作台和 Agent 服务（8092、8093）。实验脚本按方案启动独立的签发、解密和只读数据网关。格方案使用 8192、8194、8195，BSW07 使用 8292、8294、8295。两个网关都复用同一 Agent，使用同一账号的实时权限、同一批问题和时间窗。访问任务仍使用原有委派鉴权。试验密文由独立参数和密钥保存在沙箱集合，手册对象按方案与参数隔离，在线业务信封沿用原编号。

```sh
cd backend
go build -o /tmp/industrial-thesis-evaluation .
cd ../crypto-service
# 在安装了 Charm 的 Phase 2A 虚拟环境中安装服务依赖
uv pip install --python .venv-bsw07/bin/python -e '.[server,benchmark]'
.venv-bsw07/bin/python -m rcr.evaluation --gateway /tmp/industrial-thesis-evaluation --repeats 30
```

启动后输入本地管理员会话令牌。账号同时需要对应设备的采样、告警和 L2 规程访问能力。脚本交替比较两种方案，逐次核对访问审计中的方案和资源。遇到没有取得指定密文证据的回答，会记录为失败样本。按浏览器页面 `/audit-bench` 所用路径写出 JSON 与 CSV。首次签发统计使用确实发生签发的样本。密码占比计算为 ABE 解密与业务 AES 解密耗时之和除以任务总耗时。脚本退出时停止自己启动的网关与密码进程。

模型供应商计费或额度限制（`provider_billing`、`provider_quota`）单独计入 `providerFailures`。这些请求仍保留在原始 `trials` 记录中，对应的正式试验槽位可以重试。供应商限制触发时，脚本保存数据并停止。使用同一 Agent 构建、原模型和相同参数时，可通过 `--resume` 继续未完成的槽位，并保留已记录的实验环境字段。变更模型或 Agent 构建时应使用独立的输出文件，并记录实际运行的版本与配置。

历史端到端实验的 Agent 版本均为 `6bc5dfa`。每种模型包含三种查询场景、两种加密方案，每组计划完成 30 个正式试验槽位。

| 模型 | 正式试验通过数 | 供应商异常请求数 | 原始请求数 |
| --- | ---: | ---: | ---: |
| qwen-flash | 180/180 | 82 | 262 |
| qwen4-35b-a3b | 178/180 | 2 | 182 |

Qwen4 单设备 BSW07 组共有 32 次请求，30 个正式槽位通过，另外 2 次为额度限制。正式槽位通过率为 100%，按全部请求计算的成功率为 93.75%。成功样本总耗时 P50 为 3,311.311 ms。两批数据仅对应记录中的实验版本。

可以直接利用历史 JSON 原始记录重新计算各组统计，无需调用模型或覆盖原有实验文件。从 `crypto-service` 目录运行：

```sh
.venv/bin/python - <<'PY'
import json
from pathlib import Path
from rcr.evaluation import summarize

for name in ("phase2c-online", "phase2c-qwen4-35b-a3b"):
    report = json.loads(Path(f"experiments/{name}.json").read_text())
    groups = summarize(report["trials"])
    assert groups == report["groups"]
    print(name, "统计一致")
PY
```

原始记录及汇总见 [qwen-flash](experiments/phase2c-online.json) 与 [Qwen4](experiments/phase2c-qwen4-35b-a3b.json)。

对于 BSW07，在线审计中的 ABE 算法阶段仅计配对解密。其它 ABE 服务耗时还包括 HKDF、密钥解密与本地传输。微基准单独列出适配层耗时。

## 采样混合加密对照

实验取项目生成的 RHF-01 回放数据，按北京时间从 2026-11-08 的每 5 分钟采样中选出每 10 分钟一条，共 144 条。三组使用相同采样值、格 CP-ABE 参数和访问策略。按天组为一个设备自然日生成一个 256 位数据密钥，用格 CP-ABE 按访问策略加密数据密钥，用 AES-GCM 独立加密每条采样。逐条混合组为每条采样生成独立数据密钥。逐条 ABE 组使用现有 32 字节接口处理补齐后的数据块，解密后按原长度还原采样值。

从仓库根目录执行以下命令。安装 `crypto-service[benchmark]` 依赖组后使用新输出前缀。

```sh
fixture=$(mktemp)
trap 'rm -f "$fixture"' EXIT
(cd backend && go run ./cmd/bench-fixture) > "$fixture"
(cd crypto-service && python -m rcr.sampling_benchmark --fixture "$fixture" \
  --out experiments/sampling-encryption-recheck --warmups 2 --repeats 15)
```

每组预热 2 次，轮换顺序记录 15 次。同一批密文分别读取末尾 1 条、12 条和整日 144 条。每次逐字节核对解密结果，并验证缺少设备读取属性的主体被拒绝。查询复用已签发的属性私钥，按天组每次查询重新解密一次数据密钥。

| 方案 | 整日 ABE 运算次数（加密／解密） | 加密 144 条 P50 | 解密 1 条 P50 | 解密 12 条 P50 | 解密 144 条 P50 | 整日密码负载 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 按天混合加密 | 1／1 | 15.31 ms | 3.18 ms | 3.82 ms | 11.83 ms | 146.59 KiB |
| 逐条混合加密 | 144／144 | 919.63 ms | 3.22 ms | 37.95 ms | 455.27 ms | 19.31 MiB |
| 逐条 ABE | 288／288 | 1,825.13 ms | 6.27 ms | 74.18 ms | 892.40 ms | 38.60 MiB |

计时含本地密码运算、密文编解码和组装开销。公参生成与属性私钥签发另计。字节数计入二进制格密文和 AES-GCM 的随机数、认证标签与密文，数据库元数据、采样索引、通信和审计写入均在这些数字之外。逐条 ABE 组是性能基线，该组未使用 AES-GCM 的业务数据完整性校验。在线采样在跨天、后端重启或暂停再启动时创建新数据段，同一设备同一自然日可能有多个数据密钥。实验中的按天组覆盖单日只有一个数据段的情况。原始记录和分项 P50、P95 见 [CSV](experiments/2026-12-12-sampling-encryption.csv) 和 [JSON](experiments/2026-12-12-sampling-encryption.json)。

在线历史读取的存储计时包含 MongoDB 采样查询和数据密钥头查询。AES 计时只计算 AES-GCM 解密调用。Agent 按时间分摊的 ABE 指标合计了算法和服务通信，与上表的离线算法分项口径有区别。

## 过时属性私钥盘点

格 CP-ABE 签发服务拒绝低于在线服务已持久化版本的签发请求。盘点命令只统计属于当前格 CP-ABE 公参且版本低于该水位的属性私钥。显式增加 `--apply` 可删除这批过时文件。当在线服务尚未记录权限版本时，命令会停止。

```sh
python -m rcr.prune_keys --state /path/to/lattice-vault-state
```

## 手册加密与按用途签发的离线对照

先在 agent-service 目录执行 `npm run build`。再从 crypto-service 目录运行以下命令，输出须使用新文件名。

```sh
PYTHONPATH=src .venv/bin/python -m rcr.knowledge_benchmark --trials 5 --out /tmp/knowledge-keys-run.json
```

实验直接使用 Agent 的章节解析器和格 CP-ABE 算法。每章生成一把独立的随机数据密钥，AES-GCM 加密章节，格 CP-ABE 按主体和设备能力加密数据密钥。数值章节要求涉及的每台设备同时具有该类别的规程权限和历史采样权限。通用章节用独立的基础规程属性，应用层仍需逐设备检查查询范围。

实验将十台设备的三类普通规程、三类数值规程及采样权限全开，另计主体和通用规程属性。单把私钥 72 项仅在离线算法层测试。按用途划分后，单把最大 22 项。该实验未接入在线签发、审计、数据库与密钥缓存。生成时间统计每组预热一次后的五次测量，字节数按数组计算。详见[原始数据](experiments/2026-12-12-knowledge-keys.json)。

### 按用途签发与私钥文件大小

格密码服务的内部签发接口 `POST /crypto/extract` 支持可选字符串 `purpose`。省略时沿用原有属性范围和私钥标识。传入 `telemetry`、`l1`、`l2`、`l3` 时，标识按 `industrial-key-v2`、参数标识、主体标识、权限版本、用途的顺序以换行分隔，计算 SHA-256。主体标识仍须绑定账号和访问主体。一个版本内同一主体同一用途的属性范围必须固定。已有 Go 网关仍按原方式调用，权限管理继续由网关负责。

- 采样用途允许人工和数据智能体。规程用途允许人工和运维智能体。不同用途不得混签。数值权限须同时带有同一设备的同类普通规程属性。每把最多 32 项。
- 新私钥按数组检查系数范围，全部适合有符号 16 位时无损存储，超出范围则保留 64 位。旧文件加载时同样检查，原文件不改写。环乘法仍按原有精度计算。
- `skBytes` 继续统计生成阶段的 64 位数组，方便与既有审计和实验比较。新记录的 `storedArrayBytes` 统计紧凑数组。磁盘实际文件还包含元数据和 NPZ 头。缓存按需加载，最多 32 把，权限版本递增时清空。
- 使用 `PYTHONPATH=src .venv/bin/python -m rcr.prune_keys --state ~/.local/state/industrial-thesis/phase1b` 可以只读盘点旧文件。

在 agent-service 构建完成后，从 crypto-service 目录运行下列命令复现[分用途存储实验](experiments/2026-12-12-knowledge-storage.json)。使用服务和测试依赖、临时签发目录、权限版本 330 的三组授权样例。测试使用 FastAPI TestClient，逐章验证数据密钥解密许可与拒绝。耗时仅覆盖接口内重复读取，未包含实际网络、业务网关、数据库、模型调用。请使用新文件名。

```sh
PYTHONPATH=src .venv/bin/python -m rcr.knowledge_key_storage --out /tmp/knowledge-storage-run.json
```
