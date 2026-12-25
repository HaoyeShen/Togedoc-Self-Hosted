# Togedoc 自部署版

一套可在组织内网独立运行的协作文档软件，包含网页工作台、Python 服务端、管理控制台和 [Harness 桌面编辑器](harness/)。四部分源码均按 [ISC 许可证](LICENSE) 开放。

**组织自己保管账号、文档、密钥和协作数据。** 首次运行不需要向作者注册、申请授权或配置外部登录服务。服务端可断网运行。Harness 默认只编辑本机文件，由用户或管理员指定组织站点后才连接。新站点没有预设账号或预置管理员。

[下载安装包](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/latest) · [部署和管理](docs/DEPLOYMENT.md) · [客户端构建](harness/README.md) · [English](docs/EN.md)

![Togedoc 工作台，支持文档、表格、演示文稿、思维导图、白板和 Python](docs/workspace.png)

## 在自己的电脑上试用

在[发行页](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/latest)下载文件名包含自己系统和处理器架构的 **Togedoc-Server** 离线包。这四个包都已内置 Python 和依赖。核对校验值后解压，在解压目录打开终端。

也可下载较小的 `portable.zip`，内含已构建的网页和服务端源码。首次部署时，请按[部署手册](docs/DEPLOYMENT.md#选择安装方式)准备 Docker 或 Python 3.13 和相关依赖。

| 平台 | 启动服务 | 在另一个终端生成邀请码 |
| --- | --- | --- |
| Linux x64 / ARM64、macOS Apple 芯片 | `./togedoc start` | `./togedoc invite` |
| Windows x64 | `.\togedoc.cmd start` | `.\togedoc.cmd invite` |

打开 [http://127.0.0.1:5180](http://127.0.0.1:5180)，点击「创建账号」。首次注册需要刚才生成的单次邀请码和站内图片验证码。每个邀请码有效期七天。其他设备需要使用你们自己的 HTTPS 地址，详见[团队接入](docs/DEPLOYMENT.md#供团队连接)。

## 用 Docker Compose 部署

从仓库根目录运行。构建会获取基础镜像和开源依赖。内网环境可使用离线包，或在外部构建后导入镜像。

```sh
cp .env.example .env
docker compose up -d --build --wait
docker compose exec -T togedoc python -m python_server.manage invite
```

默认端口为 5180，仅绑定回环接口。容器使用非 root 用户，数据保存在持久卷。生产使用前请设置 APP_ORIGIN、配置反向代理，并在管理电脑上[配对控制台](docs/DEPLOYMENT.md#管理员配对)。注册用户不会获得站点管理权限。

## 功能与边界

| 功能 | 网页版 | Harness Community |
| --- | --- | --- |
| 文档、表格、演示文稿、思维导图、Python | 支持 | 支持 |
| 白板 | 支持 | 请使用网页版 |
| 本地文件 | 登录后保存到此浏览器 | 无需登录，直接在本机编辑 |
| 个人云文档 | 本地副本，工作台打开时约每五分钟同步 | 连接指定站点后同步 |
| 团队协作 | 实时同步、成员权限、分享与版本 | 使用相同账号和协作服务 |
| Agent | 用户配置模型地址和密钥 | 用户配置模型地址和密钥 |

- DOCX、XLSX、PPTX 等格式支持常见内容导入导出。复杂版式、宏与动画可能无法完整往返，请保留原件。Python 使用本地 WebAssembly 运行适合的简单程序。
- 默认使用本地账号、邀请制和本机验证码。邮件验证、GitHub 登录、模型服务均为选配。未配置时无须这些服务。若启用，相关请求会发送至组织或用户选择的服务。未开启邮件验证时，邮箱仅用作账号标识。
- 云端数据、附件和服务器密钥保存在实例自己的数据目录。单一服务进程管理 SQLite 和协作房间。请定期备份。暂不支持多个进程共享同一数据卷。
- 网站的「本地版」入口只分发管理员[导入到本站的安装包](docs/DEPLOYMENT.md#由本站提供-harness-安装包)。没有客户端包时不会向其他站点请求下载。

## 开发和验证

使用 Node.js 24、Python 3.13。在本机运行以下命令，Windows 把虚拟环境的 bin 目录替换为 Scripts。测试使用临时目录。

```sh
python3.13 -m venv .venv
. .venv/bin/activate
python -m pip install -r python_server/requirements.lock
npm ci
npm --prefix harness ci
npm run build
npm --prefix harness run build:office
python -m unittest discover -s tests -p 'test_*.py'
npm test
npm --prefix harness test
npx playwright install chromium
npm run test:e2e
```

测试可用已安装的 Chrome 运行，设置 `PLAYWRIGHT_CHANNEL=chrome` 即可。跨端测试分别限制浏览器、Harness 和 Python 进程只能访问回环地址，验证注册、站内安装包下载权限、个人云文档同步、两端实时互相编辑和忘记服务器。独立构建 GUI 安装包请查看 [Harness 指南](harness/README.md)。

| 路径 | 内容 |
| --- | --- |
| src、public | 网页界面、编辑器、离线运行资源 |
| python_server | HTTP、WebSocket、账号权限、存储与格式转换 |
| owner | 组织管理控制台和命令行 |
| harness | Electron 客户端、编辑器和本机服务 |
| server、tests、e2e | 格式互操作实现和测试 |
| packaging、scripts | 分发模板、构建和安装验证工具 |

运行 `python scripts/package-server.py` 生成包含预构建网页及 Python 源码的通用 ZIP。加 `--target linux-x64`、`linux-arm64`、`windows-x64` 或 `macos-arm64` 生成内含运行环境的离线包。构建需要互联网，产物在 releases/。解压后可用 `python scripts/check-install.py 解压后的服务目录` 验证启动、重启和管理员配对。第三方组件保留各自许可证，参见 [THIRD_PARTY.md](THIRD_PARTY.md)。

发行工作流仅在维护者推送版本标签时构建。安装、运行、更新或管理自己的站点均不需要该工作流。请勿将 .env、config.toml、data、管理私钥、模型密钥或真实文档提交到仓库。
