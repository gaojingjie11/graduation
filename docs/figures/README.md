# 热轧智维论文插图

| 插图 | 矢量 PDF | 可编辑 SVG | 300 dpi PNG |
| --- | --- | --- | --- |
| 热轧智维系统架构 | [PDF](system-architecture.pdf) | [SVG](system-architecture.svg) | [PNG](system-architecture.png) |
| 在线采样混合加密与授权查询 | [PDF](hybrid-encryption-flow.pdf) | [SVG](hybrid-encryption-flow.svg) | [PNG](hybrid-encryption-flow.png) |

## 建议图注

**热轧智维系统架构。** 浏览器请求和携带短期委派凭据的智能体请求均由 Go 网关校验。系统根据账号角色和授权范围解析逐设备权限。读取采样的设备属性由实际权限派生，数据智能体读取原始采样时还需具有该设备的 AI 分析权限。运维智能体使用主体属性 `actor:maintenance`。Python 密钥签发端独占主密钥，在线加密与解密端持有公参并按需读取已签发的属性私钥。Go 服务逐条加密、验证并解密采样，并在返回受保护数据前复核授权版本、记录审计。

**在线采样混合加密与授权查询。** 采样器按设备和北京时间的自然日管理活动密钥段。跨天、服务重启或恢复采样后，下一笔新采样会建立新段，同一天可有多个密钥段。每个段的数据密钥由格 CP-ABE 加密，策略、公共参数标识及数据密钥密文随段头存入 `live_telemetry_segments`。指标值由 AES-GCM 逐条加密，随机数随采样密文存入 `live_telemetry_batches`。查询按时间范围读取所授权设备的采样，再按段分组，用对应主体和授权版本的属性私钥解密每段数据密钥，随后验证并解密该段中的采样。图中展示在线采样的历史查询分支。

## 论文中的适用范围

- **权限边界**　RBAC 管理用户、角色与设备范围。以 RHF-01 为例，格 CP-ABE 采样策略要求主体为人工用户或数据智能体，并具备 `cap:telemetry.read@dev:RHF-01`。运维智能体可按授权检索规程，不能凭此读取原始采样。权限版本检查针对服务端在线访问，不保证持有旧私钥和旧密文副本的人无法离线解密。
- **加密与解密次数**　每个新密钥段生成一个独立数据密钥并保存一份段头。一次直接历史查询命中几个不同的密钥段，就需要解密几个数据密钥。单台设备当天只有一个段时，加密该段数据密钥只需一次格 CP-ABE 运算，查全天只需解密一次数据密钥。每条采样仍要分别通过 AES-GCM 认证。
- **实验口径**　[采样对照实验](../../crypto-service/README.md#采样混合加密对照)采用 RHF-01 一天 144 条采样，按天组只有一个段。该组的格密文为 140,544 字节（137.25 KiB），另有 9,560 字节的 AES-GCM 负载。两者合计 146.59 KiB，只计二进制密码负载。数据库索引、元数据、网络传输和审计另计。逐条 ABE 对照组按 32 字节分块，本批每条采样需加密两块。逐条混合加密组保留同样的 AES-GCM 处理方式，可单独比较密钥粒度的影响。

实验数据可查阅[逐次记录](../../crypto-service/experiments/2026-12-12-sampling-encryption.csv)和[参数与统计汇总](../../crypto-service/experiments/2026-12-12-sampling-encryption.json)。

## 实现位置

| 内容 | 源码 |
| --- | --- |
| RBAC 解析、采样读取属性和任务委派凭据 | [access.go](../../backend/service/thesis/access.go)、[abe_access.go](../../backend/service/thesis/abe_access.go)、[delegation.go](../../backend/router/thesis/delegation.go) |
| 三个智能体的路由与工具调用 | [runtime.ts](../../agent-service/src/runtime.ts) |
| 采样、密钥段、密文写入及逐段解密 | [live_sampling.go](../../backend/service/thesis/live_sampling.go)、[live_vault.go](../../backend/service/thesis/live_vault.go) |
| 历史查询、版本复核与缓存审计接入 | [vault.go](../../backend/router/thesis/vault.go)、[recent_telemetry.go](../../backend/router/thesis/recent_telemetry.go) |
| 属性私钥签发及格 CP-ABE 加密和解密 | [signing.py](../../crypto-service/src/rcr/signing.py)、[online.py](../../crypto-service/src/rcr/online.py) |

在仓库根目录运行 `python3 docs/figures/render_thesis_diagrams.py` 可重新导出。需要 Matplotlib 和支持简体中文的字体，例如 Hiragino Sans GB 或 Noto Sans CJK SC。矢量图可按论文版心宽度缩放，双栏通栏排版可参考 180 mm。
