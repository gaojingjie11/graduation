# 格 CP-ABE 第一阶段实验

在线 FastAPI 入口为 `rcr.online:app`（解封）和 `rcr.signing:app`（签发），使用 `crypto-service[server]` 依赖组。在线入库、接口与启动见 [Phase 1B 密文切片](../docs/superpowers/plans/2026-12-03-phase1b-online-vault.md)。以下命令用于 Phase 1A 离线复验。

本阶段复现论文算法 1–4 和式 (18)–(23)。Go 管理设备授权和 AES-GCM，Python 通过子进程 stdin/stdout 封装和解封 32 字节 DEK。实验入口读取 RHF-01 在 2026-11-08（UTC+8）的 288 条回放采样，写出密文信封后重新从磁盘加载。每次运行创建独立实验主密钥，进程退出时结束本次实验密钥生命周期。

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

Agent 明文基线在任务文档中持久化 `timingBreakdown`。从创建任务到生成终态快照计时，对重叠区间按存储、解封、MCP、模型顺序只记入一个阶段。MCP 项包含子进程握手及 RPC 往返，其他应用开销计入 `otherMs`。未命中密文切片的任务两项解封字段为零。命中切片时用网关实际计时划分 MCP 往返。终态落库与客户端网络延迟在此口径之外。
