## 自部署组织服务 1.1.1 与原版桌面客户端 1.14.0

组织可以独立管理自己的网页工作台、账号、协作、存储、邀请和客户端分发。首次安装没有预选服务器。工作台、控制台和客户端使用随包提供的资源，默认不依赖外部账号、授权或下载站。需要邮件、GitHub 登录或 AI 时，可自行配置相应服务。

源码 Docker 构建已独立加载 Word 表格、文字样式和对齐命令的类型声明。可直接从仓库构建镜像，也可用离线安装包。

### 组织管理员

下载 [Linux 一键安装程序](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.1.1/Togedoc-Server-1.1.1-Linux-Setup.run) 和 [SHA256SUMS](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.1.1/SHA256SUMS)，在同一目录核对校验结果后安装。程序会自动识别 x86-64 或 ARM64，安装离线运行环境，启用 systemd 服务并检查启动状态。

```sh
sha256sum -c SHA256SUMS --ignore-missing
sudo sh ./Togedoc-Server-1.1.1-Linux-Setup.run
sudo togedoc console
```

在同机浏览器打开 `http://127.0.0.1:5180/admin/`，用最后一条命令生成的五分钟一次性授权码登录。控制台支持邀请、成员管理、登录撤销、存储配额、维护模式、数据库备份和操作记录。首位注册用户不会自动获得管理权。

服务初始只监听本机。其他设备接入前，请设置组织自己的 HTTPS 地址和 WebSocket 反向代理。参见[部署、升级与备份](https://github.com/HaoyeShen/Togedoc-Self-Hosted/blob/v1.1.1/docs/DEPLOYMENT.md)和[控制台预览](https://github.com/HaoyeShen/Togedoc-Self-Hosted/blob/v1.1.1/docs/console.png)。

| 组织服务包 | 适用环境 |
| --- | --- |
| `…-Linux-Setup.run` | 使用 systemd 和 glibc 的 Linux，双架构通用 |
| `…-linux-x64.deb`、`…-linux-arm64.deb` | Debian / Ubuntu 服务，和通用安装程序任选其一 |
| `…-linux-x64.tar.gz`、`…-linux-arm64.tar.gz` | 用户目录直接解压运行 |
| `…-macos-arm64.tar.gz`、`…-windows-x64.zip` | Apple 芯片 Mac、Windows x64 离线服务 |
| `…-portable.zip` | 已构建网页、服务端源码和 Compose 配置，自备 Docker 或 Python 3.13 与依赖 |

### 成员客户端

**原版 Togedoc Harness 1.14.0** 沿用原有应用标识与本地资料库。请先同步或导出未保存内容、备份本地文件并退出旧版本。

[macOS 通用 PKG](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.1.1/Togedoc-Harness-1.14.0-macOS-universal.pkg) · [Windows x64 EXE](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.1.1/Togedoc-Harness-1.14.0-Windows-x64.exe) · [Linux x64 DEB](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.1.1/Togedoc-Harness-1.14.0-linux-x64.deb) · [Linux ARM64 DEB](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.1.1/Togedoc-Harness-1.14.0-linux-arm64.deb)

**Harness Community 1.1.1** 有独立配置，可和原版并存。提供 macOS 通用 DMG、Windows x64 EXE 与 Windows x64 免安装 ZIP。

安装后可以直接编辑本机文件。进入「团队空间」填写组织站点，确认后再登录。两种版本共用新版工作台、白板与统一编辑器，支持四种语言、深色模式与自定义菜单。组织可通过 `TOGEDOC_TEAM_ORIGIN` 锁定服务器，也可以[在自己的网站提供安装包](https://github.com/HaoyeShen/Togedoc-Self-Hosted/blob/v1.1.1/docs/DEPLOYMENT.md#由本站提供-harness-安装包)。

macOS 应用采用临时签名，PKG 无发行商签名，未经 Apple 公证。Windows 文件未做发行商代码签名。部署前请核对来源与校验值，按组织要求签名和分发。
