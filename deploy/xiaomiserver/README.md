# xiaomiserver 自动部署

GitHub Actions 在拉取请求和 main 推送时运行 Go、Agent 和密码服务测试。测试通过后，GitHub Actions 通过 SSH 发送该提交的源码。服务器对比各服务的构建输入，只重建有改动的服务，镜像标签由服务名和提交 SHA 组成。发布任务使用受限的 SSH 密钥调用服务器上的部署入口。服务器在锁内核对 main 的当前 SHA 和镜像版本，运行 Compose 等待服务进入健康状态，再检查 Web 页面、Go 网关和 Agent 的 HTTP 响应。

## 首次安装

服务器部署目录为 `/opt/industrial-graduation`，由 root 持有。将 `deploy.sh` 安装为该目录下 root 拥有的可执行文件，再运行 `init.py` 生成服务器独立的数据库、应用密钥及初始管理员密码。部署账号 `graduation-deploy` 的 SSH 公钥只允许运行这个入口。GitHub Actions 使用仓库 Secret `SERVER_IP`、`SERVER_USER`、`SERVER_SSH_KEY` 和 `SERVER_KNOWN_HOSTS`。模型配置位于 `private/agent/models.local.yaml`。部署脚本本身更新时，需要同步安装到服务器。

新实例使用独立数据卷，第一次启动建立密钥及演示数据。服务器管理员可在 `private/backend.env` 查阅首次生成的 admin 密码。写入操作影响服务器实例的独立数据。服务器端修改账户密码后，初始化密码不会覆盖现有密码。短信和邮件使用各自的服务端配置。

## 访问

服务监听服务器的 `127.0.0.1:18092`。本机可以通过 SSH 转发后打开 `http://127.0.0.1:18092/`。

```sh
ssh -N -L 18092:127.0.0.1:18092 xiaomiserver
```

手机从公网访问时可由服务器上的 HTTPS 域名转发该端口。Web 入口同时提供 `/api/thesis/` 和 `/api/agent/`，Agent 流式接口关闭了代理缓冲。

## 更新与保留

服务器使用名为 industrial-graduation 的独立 Buildx 构建器，部署后将可回收构建缓存压缩到 512 MB 以内。Compose 仅管理 `industrial-graduation` 项目。新版本探活失败时，脚本重新启动上一个已验证版本。成功后保留当前和上一版的镜像标签与发布配置，清理更旧且可删除的本项目镜像和退出的临时容器。业务数据卷、密钥目录和服务器其他项目独立保留。
