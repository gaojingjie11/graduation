# xiaomiserver 自动部署

GitHub Actions 在拉取请求和 main 推送时运行 Go、Agent 和密码服务测试。测试通过后，GitHub Actions 通过 SSH 发送该提交的源码。服务器对比各服务的构建输入，只重建有改动的服务，镜像标签由服务名和提交 SHA 组成。发布任务使用受限的 SSH 密钥调用服务器上的部署入口。服务器在锁内核对 main 的当前 SHA 和镜像版本，运行 Compose 等待服务进入健康状态，再检查 Web 页面、Go 网关和 Agent 的 HTTP 响应。

## 首次安装

服务器部署目录为 `/opt/industrial-graduation`，由 root 持有。将 `deploy.sh` 安装为该目录下 root 拥有的可执行文件。部署账号 `graduation-deploy` 的 SSH 公钥只允许运行这个入口。GitHub Actions 使用仓库 Secret `SERVER_IP`、`SERVER_USER`、`SERVER_SSH_KEY` 和 `SERVER_KNOWN_HOSTS`。模型配置位于 `private/agent/models.local.yaml`。部署脚本本身更新时，需要同步安装到服务器。

### 共用基础设施与隔离设计

- **PostgreSQL / MongoDB / MinIO（共用实例、独立账号与库/桶）**：通过外部 Docker 网络 `shared-infra` 访问服务器公用的 `sc-postgres`（数据库 `industrial_thesis`、账号 `graduation`）、`mongo`（数据库 `industrial_vault`、最小权限账号 `graduation`）和 `minio`（存储桶 `industrial-docs` 与 `industrial-thesis-avatars`、最小权限账号 `graduation-vault`）。
- **Redis（Pod 内本地隔离）**：复用服务器已有的 `redis:alpine` 镜像，在 `web` 所在网络命名空间内监听 `127.0.0.1:6382` 并持久化到独立卷 `redis`，登录会话与遥测读缓存与其他项目彻底隔离。
- **凭据初始化**：在公用库建好对应账号与库/桶后，可通过环境变量 `THESIS_SHARED_PG_PASSWORD`、`THESIS_SHARED_MONGO_PASSWORD`、`THESIS_SHARED_MINIO_PASSWORD` 运行 `init.py` 生成 `/opt/industrial-graduation/private` 下的凭据与应用密钥（已存在的文件不会被覆盖）。首次启动建立密钥及演示数据，初始管理员密码可查阅 `private/backend.env`。

## 访问

服务由 `web` 容器监听服务器的 `127.0.0.1:18092`。本机可以通过 SSH 转发后打开 `http://127.0.0.1:18092/`。

```sh
ssh -N -L 18092:127.0.0.1:18092 xiaomiserver
```

手机从公网访问时可由服务器上的 HTTPS 域名转发该端口。Web 入口同时提供 `/api/thesis/` 和 `/api/agent/`，Agent 流式接口关闭了代理缓冲。

## 更新与保留

服务器使用默认 Docker 构建器构建镜像（不再常驻独立 Buildx 容器），部署后通过 `docker builder prune` 将构建缓存控制在 512 MB 以内。Compose 仅管理 `industrial-graduation` 项目。新版本探活失败时，脚本重新启动上一个已验证版本。成功后保留当前和上一版的镜像标签与发布配置，清理更旧且可删除的本项目镜像和退出的临时容器。公用库数据、密钥目录和服务器其他项目独立保留。
