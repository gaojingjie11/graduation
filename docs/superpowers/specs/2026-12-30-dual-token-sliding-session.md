# 长短 Token 滑动续期会话设计

日期：2026-12-30

## 1. 目标与边界

- 将现有固定 8 小时单 Token 升级为 **短 Access Token（30 分钟）+ 长 Refresh Token（7 天滑动续期，在线持续有效、无绝对上限）**。
- 保留**单账号同一凭证版本最多 3 个并发会话**，超出上限时淘汰**最久未活跃（LRU）**的会话而非最早登录的活跃会话。
- **Web 端**：长 Token 存 `HttpOnly; SameSite=Lax; Path=/api/thesis/session` Cookie（HTTPS 自动加 `Secure`），短 Token 仅存内存，关浏览器重开后自动静默换票恢复登录。
- **手机端（uni-app）**：长 Token 持久化在本地存储（`uni.setStorageSync`），短 Token 存内存，冷启动自动无感恢复登录；保留对旧版 APK（未传 `X-Client-Type`）的兼容字段 `data.token`。
- **Agent 委派零中断**：刷新短 Token 时复用同一会话 ID（`jti = sid`），运行中的 AI 任务与 SSE 流不因换票中断；登出、改密码、第 4 台设备顶掉或长 Token 7 天离线过期时立即失效。

## 2. 令牌结构

| 令牌 | 格式 | 有效期 | 携带方式 | 校验边界 |
| --- | --- | --- | --- | --- |
| Access Token | HS256 JWT（`typ="access"`, `sub`, `jti=sid`, `credentialVersion`, `exp=+30m`） | 30 分钟 | `Authorization: Bearer` | `/api/thesis/*`、`/api/agent/*`、SSE、委派兑换；拒绝 `typ="refresh"` |
| Refresh Token | HS256 JWT（`typ="refresh"`, `sub`, `jti=sid`, `credentialVersion`, `rtid=<24B random>`, `exp=+7d`）；Redis 仅存 `sha256(token)` | 7 天滑动续期 | Web：`HttpOnly` Cookie `thesis_rt`；Mobile：JSON Body | 仅限 `POST /api/thesis/session/refresh` 与 `DELETE /api/thesis/session` |

## 3. Redis 会话存储模型

同一 `username + credentialVersion` 维护两类 Key：

1. **活跃会话索引（ZSET）**：`thesis:login:idx:<b64(user)>:<ver>`
   - `member = sid`，`score = lastActiveMs`，`TTL = 7天`。
   - 新登录原子清理已过期会话后，若数量 > 3，按 `score` 从低到高淘汰最久未活跃会话并同步删除对应会话 Hash。
2. **单会话状态（Hash）**：`thesis:login:sess:<b64(user)>:<ver>:<sid>`，独立 `TTL = 7天`
   - 字段：`rt_hash`、`prev_rt_hash`、`rotated_at`、`client`、`created_at`、`last_seen_at`。
   - 刷新 Lua 原子脚本：
     - 命中 `rt_hash`：轮换 `prev_rt_hash = rt_hash`、`rt_hash = new_hash`、`rotated_at = now`，重置 Hash 与 ZSET 的 `EXPIRE = 7天`，更新 `ZADD idx now sid` → 返回 `rotated`。
     - 命中 `prev_rt_hash` 且 `now - rotated_at <= 15s`（并发宽限窗口）：不再次轮换、不覆写较新 Cookie，仅续期 TTL → 返回 `grace`。
     - 命中 `prev_rt_hash` 且超出 15s：判定为长 Token 窃取重放，立即删除该 `sid` 会话 → 返回 `reused`（客户端收到 `401` 并清 Cookie）。

## 4. 接口契约

- `POST /api/thesis/login`、`POST /api/thesis/login/sms`、`PUT /api/thesis/session/personal-password`、`PUT /api/thesis/profile/mobile`：
  - 始终返回 `data.token`（Access Token）与 `data.expiresIn`（秒）。
  - 请求头 `X-Client-Type: mobile` 时，额外返回 `data.refreshToken` 与 `data.refreshExpiresIn`（604800）。
  - 其他客户端（含 Web）通过 `Set-Cookie: thesis_rt=...; HttpOnly; SameSite=Lax; Path=/api/thesis/session; Max-Age=604800` 下发长 Token，不暴露在 JSON 中；HTTPS / `X-Forwarded-Proto: https` 自动附加 `Secure`。
  - 未传 `X-Client-Type` 的旧版非浏览器调用兼容期沿用 `data.token`；网页端显式传 `X-Client-Type: web`、新版手机端显式传 `X-Client-Type: mobile`。
- `POST /api/thesis/session/refresh`：
  - 优先读 JSON `refreshToken`（Mobile），否则读 `thesis_rt` Cookie（Web，并拒绝 `Sec-Fetch-Site: cross-site`）。
  - 校验账号仍启用、`CredentialVersion` 未变、Redis 会话有效。
  - 返回新 `data.token`（同一 `sid`）与 `data.expiresIn`；`rotated` 时更新 Cookie / 返回新 `refreshToken`，`grace` 时保持已有 Cookie 不被旧请求覆写。
- `DELETE /api/thesis/session`：
  - 凭 `accessToken` 或 `thesis_rt` 识别并撤销当前 `sid`，始终下发清除 `thesis_rt` Cookie。

## 5. 客户端无感续期

- **Web（`frontend/src/api/thesis/auth.ts`）**：
  - 统一 `sessionEpoch()` 区分「同一会话静默换票」与「登出/换账号」，确保 27 分钟静默换票不中断 SSE 流、不清空页面缓存。
  - `/api/thesis`（`index.ts`、`actions.ts`）、`/api/agent`（`agent.ts`）和 `streamAgentTask()` 共用同一 Single-Flight `refreshAccessToken()` 锁；距离过期 ≤ 3 分钟提前静默预刷新，遇 `401` 自动刷新重试 1 次。
  - 路由守卫冷启动无内存 Token 时自动调一次 `bootstrapSession()` 静默恢复登录；通过 `BroadcastChannel('thesis-auth')` 同步多标签页的刷新与登出。
- **Mobile（`mobile/lib/api.js`）**：
  - 所有鉴权请求带 `X-Client-Type: mobile`，`refreshToken` 存 `uni.setStorageSync('thesis_rt')`。
  - 启动页/工作台检测本地 `thesis_rt` 自动无感换票；`request()` 遇 `401` 走 Single-Flight 刷新重放，仅刷新失败（`401`）时清除本地票据跳转登录页。
