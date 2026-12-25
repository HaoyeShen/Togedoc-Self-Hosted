# Togedoc 自部署手册

每个实例都有自己的 SQLite 数据库、文件目录、账号、邀请、协作房间、登录密钥和管理员配对。初次运行不会创建示例用户，也没有通用管理员密码。无需连接项目作者的服务即可使用网页和桌面客户端。

## 选择安装方式

| 使用环境 | 选择 | 运行时网络 |
| --- | --- | --- |
| 只有内网，或不希望在服务器安装依赖 | 与系统匹配的离线包，见包内 README | 自己的网络即可 |
| 已有 Docker Compose | 从源码目录或预编译 portable.zip 构建 | 构建时获取镜像和依赖，运行时可离线 |
| 已有 Python 3.13 | portable.zip 或源码 | 安装依赖时需软件包源，运行时可离线 |

系统包名称中的 `linux-x64` 面向 x86-64，`linux-arm64` 面向 AArch64。Linux 使用 glibc 2.28 或更高版本。Windows 包为 x64。macOS 服务包为 Apple 芯片，Harness 的 macOS 客户端同时含 Intel 和 Apple 芯片代码。安装前核对 SHA256SUMS。Linux 可执行 `sha256sum -c SHA256SUMS --ignore-missing`，macOS 可用 `shasum -a 256 文件名`，Windows 可用 `Get-FileHash 文件名 -Algorithm SHA256`。

离线包解压到可写目录，在该目录下执行 `./togedoc start`，另开终端执行 `./togedoc invite`。Windows 使用 `.\togedoc.cmd`。如需调整配置，复制 `config.example.toml` 为 `config.toml`。环境变量优先于此文件。第一次测试建议保留默认设置。

## Docker Compose

在仓库根目录或解压后的 portable 目录中运行。使用 Docker Compose v2。

```sh
cp .env.example .env
docker compose up -d --build --wait
docker compose exec -T togedoc python -m python_server.manage invite
```

同一台电脑打开 [http://127.0.0.1:5180](http://127.0.0.1:5180)。点「创建账号」，输入姓名、邮箱、密码、刚生成的邀请码和站内图片验证码。邀请码只用一次，七天内有效。新账号有自己的工作空间。继续执行最后一行可以再生成一个邀请码。

容器用 UID 10001 运行，数据保存在命名卷 `togedoc-data` 内。默认只发布到宿主机回环接口。查看状态用 `docker compose ps` 和 `docker compose logs --tail 60 togedoc`。修改 .env 后需要 `docker compose up -d --force-recreate --wait`。采用宿主机目录挂载时必须事先让容器用户能写入该目录。不要让静态网站根目录指向数据目录。

若有一台可联网、与目标机器同架构的构建机，可执行 `docker build -t togedoc-local:1.0.0 .`，再用 `docker save -o togedoc-image.tar togedoc-local:1.0.0` 导出。在目标机 `docker load -i togedoc-image.tar`，将 compose.yaml 的 `build: .` 替换为 `image: togedoc-local:1.0.0`，执行 `docker compose up -d --pull never --no-build --wait`。镜像里没有运行数据。

## 用本机 Python 运行

源码版先在开发电脑上用 Node.js 24 执行 `npm ci` 和 `npm run build`。从 portable.zip 安装可略过这一步，包内已有 dist。

```sh
python3.13 -m venv .venv
.venv/bin/python -m pip install -r python_server/requirements.lock
.venv/bin/python -m python_server.app
# 保持服务运行，在同一目录另开终端
.venv/bin/python -m python_server.manage invite
```

Windows 将 `.venv/bin/python` 换为 `.venv\Scripts\python.exe`。原生进程直接读取环境变量，.env 由 Compose 读取。默认监听 127.0.0.1:5180。默认数据位置是当前目录的 data/。服务、管理命令应使用相同工作目录和 DATA_DIR。请使用普通用户，限制数据目录及配置文件的读取权限。

## 供团队连接

在自己的 DNS 配置站点名。举例用 `docs.example.org`，请替换为你们的域名，内网也可以。APP_ORIGIN 设为浏览器实际使用的 `https://docs.example.org`，没有路径。非标准端口应写入地址。HTTPS 下登录 Cookie 自动启用 Secure。不要把 127.0.0.1 发给其他电脑。远程站点必须使用 HTTPS，内网证书需在成员设备上受信任。

在同一台机器部署反向代理，外部只开放 HTTPS 入口。以下 Nginx 示例需要换成自己的证书路径。代理转发所有路径，包括 /api/、/collab/ 和 /owner/control。

```nginx
# map 位于 http 块中
map $http_upgrade $connection_upgrade {
    default upgrade;
    '' close;
}

server {
    listen 443 ssl;
    server_name docs.example.org;
    ssl_certificate     /etc/nginx/tls/docs.crt;
    ssl_certificate_key /etc/nginx/tls/docs.key;
    client_max_body_size 26m;
    location / {
        proxy_pass http://127.0.0.1:5180;
        proxy_http_version 1.1;
        proxy_set_header Host $http_host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-Proto https;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection $connection_upgrade;
        proxy_read_timeout 3600s;
        proxy_buffering off;
    }
}
```

只有代理会覆盖 X-Real-IP 且后端不允许访客直接访问时，才将后端实际看到的代理 IP 填入 TRUSTED_PROXIES，多个地址以逗号分隔。原生同机代理通常为 127.0.0.1，Docker 中常为对应网桥的网关。不能信任所有来源。未配置会把请求归到直接连接的地址，同一代理下的多人登录会共享限额。局域网可采用内部 DNS、内部 CA 和统一部署的信任根，应用本身无须访问公网。

在组织的服务管理器中设置启动命令、工作目录、数据路径和自动重启。每份数据只运行一个服务进程。多人在线编辑的房间、短期验证码和限速计数都在当前进程中，不能用多个进程共享 SQLite 文件。

## 管理员配对

管理权限取决于组织生成的密钥。普通网站账号与站点管理员相互独立。管理电脑可使用离线包的 `./togedoc owner`，或在装有 Python 3.13 与 PyNaCl 的目录使用 `python owner/console.py`。图形界面还需要 Tk，命令行不需要。以下用后者演示。

1. 在管理电脑生成配对公钥。若服务在本机，站点可换成 `http://127.0.0.1:5180`。每次使用相同的站点地址。
   ```sh
   python owner/console.py --site https://docs.example.org public
   ```
2. 在服务器用上一步显示的公钥配对，记录输出的 PAIR FINGERPRINT。离线包使用 `./togedoc pair 公钥` 并重启进程。
   ```sh
   docker compose exec -T togedoc python -m python_server.manage pair 公钥
   docker compose restart togedoc
   ```
3. 在管理电脑验证服务器指纹。后续用 status 查看状态，invite 创建单次邀请码，registration 切换注册方式。不写子命令可打开图形控制台。
   ```sh
   python owner/console.py --site https://docs.example.org pair 指纹
   python owner/console.py --site https://docs.example.org status
   python owner/console.py --site https://docs.example.org invite
   python owner/console.py --site https://docs.example.org registration invite
   ```

管理私钥在管理电脑的 `~/.togedoc-owner/` 下按站点隔离。可通过 TOGEDOC_OWNER_DIR 指定私有目录。服务端保存 data/owner-pair.json。不要发出私钥、整个配对文件、data/session-secret 或验证码。服务端拒绝直接覆盖已有配对。如必须更换管理设备，先停机并完整备份，移出旧配对文件和管理机对应站点的旧密钥目录，再重新配对、重启、验证。

## 登录和可选服务

- INITIAL_REGISTRATION 仅用于新数据库。invite 需要邀请码，closed 暂停注册，open 允许公开注册。之后通过控制台或 registration 子命令修改。不要只改初始化变量来切换已在运行的实例。
- 默认 REGISTRATION_MODE=local。图片和音频验证码由本机生成。未启用邮件时，邮箱仅作为登录标识，未验证邮箱所有权。请保留邀请制，或先启用邮件验证再开放注册。
- 可选邮件验证需设置 REGISTRATION_EMAIL_VERIFY=true、SMTP_HOST、SMTP_PORT、SMTP_FROM、SMTP_USER、SMTP_PASSWORD。465 使用隐式 TLS，其他端口使用 STARTTLS。可以使用内部邮件系统。
- 可选 GitHub 登录需管理员在控制台配置本组织的 OAuth App。回调地址是本站 /api/auth/github/callback。启用并使用时需要访问 GitHub。保持 local 即可保留本地账号。完全离线时不要配置 GitHub。
- Agent 默认为空，用户可以指定组织自己的模型接口。使用时文档上下文可能发送到所选模型。网页直接访问模型，服务需允许组织站点的 CORS 请求。未配置模型仍可编辑、保存、导入导出和协作。

## 由本站提供 Harness 安装包

首次启动 Harness Community 时使用本地工作台。点击「团队空间」，输入本组织站点地址并登录。退出账号后可切换或忘记服务器。管理设备可设置 TOGEDOC_TEAM_ORIGIN，将客户端锁定到指定的组织地址。不同站点的团队会话和同步缓存分别存放。网站打开桌面应用只会确认已选的同一站点，不会替用户改服务器。

管理员核对发布包的 SHA-256 后，在服务器导入需要的客户端。下列为 POSIX shell 示例。Windows 离线服务用 `.\togedoc.cmd install-client windows 文件路径`。

```sh
docker compose exec -T togedoc python -m python_server.manage install-client mac - < Togedoc-Harness-Community-1.0.0-macOS-universal.dmg
docker compose exec -T togedoc python -m python_server.manage install-client windows - < Togedoc-Harness-Community-1.0.0-Windows-x64.exe
# 离线版也可以直接读包文件
./togedoc install-client windows Togedoc-Harness-Community-1.0.0-Windows-x64.exe
```

网站仅向已登录用户提供 data/downloads/ 下的这两个文件。没有上传的平台将提示联系管理员，绝不会回退到别的下载站。更换客户端包时重复导入即可。

## 备份、恢复与升级

停止服务后完整备份数据目录，并单独保存配置文件和管理员私钥。仅控制台的数据库备份不含用户附件。Docker 示例在包含 compose.yaml 的目录运行，备份文件应转移到受限存储。

```sh
umask 077
docker compose stop togedoc
docker compose run --rm -T --no-deps togedoc tar -C /var/lib/togedoc -czf - . > "togedoc-$(date +%Y%m%d-%H%M%S).tgz"
docker compose start togedoc
```

恢复时先用新的空数据目录或新的 Compose 项目名，使用同版本镜像，在启动前用 `docker compose run --rm -T --no-deps togedoc tar -C /var/lib/togedoc -xzf - < 备份文件.tgz` 导入自己可信的备份。务必核对项目和端口，确保不会覆盖在线实例。升级应先验证恢复副本，保留旧版本与升级前的备份。切勿使用 `docker compose down -v` 删除仍需保留的卷。

## 排查

- 浏览器或 Harness 连接失败时，先在同一设备打开本站 `/api/health`，检查 selfHosted 和 ok，核对站点地址、证书和防火墙。
- 注册或登录提示来源错误时，核对 APP_ORIGIN 与地址栏的协议、主机和端口。localhost 和 127.0.0.1 是两个不同地址。
- 能浏览文件但不能协作时，检查代理是否允许 WebSocket Upgrade 和长连接。
- 若需要验证隔离性，断开测试机公网后以本地地址启动、注册和创建文档，再用 Harness 连接同一台机器。源码附带的端到端测试会主动阻止非回环请求。
