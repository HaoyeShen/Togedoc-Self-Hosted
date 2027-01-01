# Togedoc 自部署版

在自己的服务器上运行协作文档、表格、演示文稿、思维导图、白板和 Python 工作台。每个组织自行管理账号、文件、协作、密钥、备份和安装包。首次启动没有预设用户或上游服务器，使用本地账号不依赖外部登录、授权或下载服务。

[下载 1.2.0](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/tag/v1.2.0) · [部署手册](docs/DEPLOYMENT.md) · [桌面客户端](harness/README.md) · [English](docs/EN.md) · [ISC](LICENSE)

![网页工作台](docs/workspace.png)

## 试用新版编辑器

[下载离线图文指南与三个示例](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.2.0/Togedoc-Editor-Guide-1.2.0.zip)。解压后打开 HTML 查看操作步骤，或在工作台选择「导入文件」。在三类编辑器中按 `Option + /` 或 `Alt + /` 可以查找工具。

- **思维导图**支持 Markdown 大纲、任务进度、分支整理和时间轴。可将整图或当前分支导出为可编辑的演示文稿或表格。
- **表格**提供函数助手、区域填充、条件格式、去重、转置和分组汇总。汇总结果保存在新工作表，明细变化后需重新生成。
- **演示文稿**支持从大纲生成多页、六种可编辑模板、可跳转目录、批量排版和动画。

## 在 Linux 上安装组织服务

下载 [Linux 通用安装程序](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.2.0/Togedoc-Server-1.2.0-Linux-Setup.run) 和 [SHA256SUMS](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.2.0/SHA256SUMS)，在下载目录执行以下命令。适用于有 systemd 和 glibc 的 x86-64、ARM64 主机。安装程序自带两个架构的 Python、网页和服务端依赖，自动选择架构、创建专用系统用户、注册服务并检查启动状态。

```sh
sha256sum -c SHA256SUMS --ignore-missing
sudo sh ./Togedoc-Server-1.2.0-Linux-Setup.run
sudo togedoc console
```

确认校验结果中所选文件显示 OK 后再安装。用最后一条命令在服务器生成一次性授权码，在同机浏览器打开 [组织控制台](http://127.0.0.1:5180/admin/)。授权码五分钟内有效。进入「邀请」生成成员邀请码，在 [工作台](http://127.0.0.1:5180/) 注册。普通账号没有站点管理权限。

远程机器初次设置可用 `ssh -L 5180:127.0.0.1:5180 用户@服务器`。给其他设备使用前，请设置本组织的 HTTPS 地址与 [WebSocket 反向代理](docs/DEPLOYMENT.md#供团队连接)。默认服务只监听本机。Debian、Ubuntu 也可以安装对应架构的 `Togedoc-Server-*.deb`。两种安装方式任选一种。

![组织控制台包含概览、成员、邀请、操作记录和站点设置](docs/console.png)

控制台可查看服务与存储状态、查找或停用账号、撤销登录、调整存储上限、管理注册和邀请、切换维护模式、查看操作记录及创建数据库备份。请另外备份附件和配置。支持简体中文、繁体中文、英文、日文和深色模式。

## 给成员安装桌面端

[发行页](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/tag/v1.2.0)中，`Togedoc-Harness-1.15.0` 是沿用原应用标识的升级包。请先保存文件、备份本地资料并退出旧版本。`Togedoc-Harness-Community-1.2.0` 有独立的应用标识与配置，可和原版并存。

| 平台 | 原版客户端 | 并行安装的 Community 版 |
| --- | --- | --- |
| macOS Intel 与 Apple 芯片 | [通用 PKG](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.2.0/Togedoc-Harness-1.15.0-macOS-universal.pkg) | 通用 DMG |
| Windows x64 | [安装程序 EXE](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.2.0/Togedoc-Harness-1.15.0-Windows-x64.exe) | 安装程序 EXE、免安装 ZIP |
| Debian / Ubuntu 桌面 | [x64 DEB](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.2.0/Togedoc-Harness-1.15.0-linux-x64.deb) · [ARM64 DEB](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.2.0/Togedoc-Harness-1.15.0-linux-arm64.deb) | — |

打开客户端即可编辑本机文件。进入「团队空间」，输入组织提供的 HTTPS 站点，再使用该站点的账号登录。首次连接前客户端不会自行选择站点。切换时先完成同步，退出账号，再切换或忘记服务器。管理员可以设置 `TOGEDOC_TEAM_ORIGIN` 固定站点，或将安装包[导入自己的网站](docs/DEPLOYMENT.md#由本站提供-harness-安装包)。

![桌面客户端连接组织服务器](docs/client-connect.png)

macOS 应用采用临时签名，安装包未经 Apple 公证。Windows 安装程序未做发行商代码签名。请核对来源与校验值，遵循组织的签名与设备管理要求。

## 其他部署方式

| 发行文件 | 使用方式 |
| --- | --- |
| `Togedoc-Server-1.2.0-linux-{x64,arm64}.tar.gz`、`…-macos-arm64.tar.gz` | 解压后执行 `./togedoc start`，在另一个终端运行 `./togedoc console` 或 `./togedoc invite` |
| `Togedoc-Server-1.2.0-windows-x64.zip` | 解压后执行 `.\togedoc.cmd start`，另开终端执行 `.\togedoc.cmd console` |
| `Togedoc-Server-1.2.0-portable.zip` | 已构建网页与服务端源码，使用 Docker Compose 或自行安装 Python 3.13 和依赖 |

使用 Compose 时，在仓库根目录或 portable 解压目录执行以下命令。首次构建需访问镜像与软件包源，运行时可断网。

```sh
cp .env.example .env
docker compose up -d --build --wait
docker compose exec -T togedoc python -m python_server.manage console
```

每份数据只运行一个服务进程。邮件验证、GitHub 登录和用户配置的 AI 模型均为可选服务。启用后相关请求会发送至所选服务。未启用邮件验证时，邮箱仅用作登录标识。DOCX、XLSX、PPTX 的复杂版式、宏和动画可能无法完整往返，请保留原件。Python 使用本机 WebAssembly 运行简单程序。

## 开发与验证

使用 Node.js 24 和 Python 3.13。Windows 将虚拟环境的 `bin` 目录换为 `Scripts`。测试只使用临时实例。

```sh
python3.13 -m venv .venv
. .venv/bin/activate
python -m pip install -r python_server/requirements.lock
npm ci
npm --prefix harness ci
npm run build
npm --prefix harness run build:office
npm --prefix harness run check:studio
python -m unittest discover -s tests -p 'test_*.py'
npm test
npm --prefix harness test
npx playwright install chromium
npm run test:e2e -- --workers=1
```

可设置 `PLAYWRIGHT_CHANNEL=chrome` 使用已安装的 Chrome。端到端测试串行验证控制台、站内分发、两套独立组织、个人同步、网页与桌面实时编辑和断开连接。测试限制应用进程访问非回环地址。

`src/admin` 是网页控制台，`python_server` 提供 HTTP、WebSocket 和管理接口，`owner` 保留独立配对工具，`harness` 包含桌面版。构建方式见 [打包说明](docs/DEPLOYMENT.md#从源码构建发行文件) 和 [第三方许可](THIRD_PARTY.md)。将全部 15 个发行文件放在独立目录中，维护者可运行 `python scripts/check-release.py 发行目录 --write` 从 `docs/editors/` 制作离线指南 ZIP 并创建 `SHA256SUMS`，再次运行时去掉 `--write` 即可校验。工具也会比对通用 Linux 安装程序中两份离线包与独立发布文件是否一致。请勿提交配置、密钥、数据目录或用户文件。
