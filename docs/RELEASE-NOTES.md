## Togedoc 自部署版 1.2.0 · Harness 1.15.0

这次更新覆盖网页版、原版客户端和 Community 客户端。可以用一份大纲整理导图、安排任务，再把选中的分支转成可编辑的演示文稿或表格。

**[下载离线图文指南和三份示例](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.2.0/Togedoc-Editor-Guide-1.2.0.zip)**。解压后打开 HTML，或在工作台选择「导入文件」，试用读书周导图、渠道销售表格和书店回顾演示文稿。示例均使用虚构数据。

### 编辑器更新

- **思维导图**支持批量导入 Markdown 大纲与待办，移动和复制分支，追踪任务进度，切换时间轴和目录树。在「视图」中选择「导出为 Office 文件」，可将整图或分支转换为 PPTX 或 XLSX，默认不包含备注。
- **表格**新增 43 个函数的使用助手、区域选取与统计、相对引用填充、条件格式、分组汇总、去重、转置与拆列。汇总表保留生成时可见行的结果，明细变动后请重新生成。
- **演示文稿**支持从大纲生成多页、插入六种可编辑模板和可跳转目录。按住 Shift 多选对象，可以统一尺寸、对齐分布或安排依次淡入。
- **工具栏**为不同命令提供更易区分的图标。点击「查找工具」，或按 `Option + /`（Windows 和 Linux 使用 `Alt + /`），输入「汇总」「目录」或「导出」即可定位操作。

### 安装与升级

建议先备份组织配置、数据和附件，再沿用现有安装方式升级服务端和成员客户端。旧版客户端升级前请保存未同步的编辑。自部署版保持独立，不预设组织服务器。详见[备份、升级和恢复](https://github.com/HaoyeShen/Togedoc-Self-Hosted/blob/v1.2.0/docs/DEPLOYMENT.md)。

### 组织管理员

下载 [Linux 一键安装程序](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.2.0/Togedoc-Server-1.2.0-Linux-Setup.run) 和 [SHA256SUMS](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.2.0/SHA256SUMS)，在同一目录核对校验结果后安装。程序会自动识别 x86-64 或 ARM64，安装离线运行环境，启用 systemd 服务并检查启动状态。

```sh
sha256sum -c SHA256SUMS --ignore-missing
sudo sh ./Togedoc-Server-1.2.0-Linux-Setup.run
sudo togedoc console
```

在同机浏览器打开 `http://127.0.0.1:5180/admin/`，用最后一条命令生成的五分钟一次性授权码登录。控制台支持邀请、成员管理、登录撤销、存储配额、维护模式、数据库备份和操作记录。首位注册用户不会自动获得管理权。

服务初始只监听本机。其他设备接入前，请设置组织自己的 HTTPS 地址和 WebSocket 反向代理。参见[部署、升级与备份](https://github.com/HaoyeShen/Togedoc-Self-Hosted/blob/v1.2.0/docs/DEPLOYMENT.md)和[控制台预览](https://github.com/HaoyeShen/Togedoc-Self-Hosted/blob/v1.2.0/docs/console.png)。

| 组织服务包 | 适用环境 |
| --- | --- |
| `…-Linux-Setup.run` | 使用 systemd 和 glibc 的 Linux，双架构通用 |
| `…-linux-x64.deb`、`…-linux-arm64.deb` | Debian / Ubuntu 服务，和通用安装程序任选其一 |
| `…-linux-x64.tar.gz`、`…-linux-arm64.tar.gz` | 用户目录直接解压运行 |
| `…-macos-arm64.tar.gz`、`…-windows-x64.zip` | Apple 芯片 Mac、Windows x64 离线服务 |
| `…-portable.zip` | 已构建网页、服务端源码和 Compose 配置，自备 Docker 或 Python 3.13 与依赖 |

### 成员客户端

**原版 Togedoc Harness 1.15.0** 沿用原有应用标识与本地资料库。请先同步或导出未保存内容、备份本地文件并退出旧版本。

[macOS 通用 PKG](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.2.0/Togedoc-Harness-1.15.0-macOS-universal.pkg) · [Windows x64 EXE](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.2.0/Togedoc-Harness-1.15.0-Windows-x64.exe) · [Linux x64 DEB](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.2.0/Togedoc-Harness-1.15.0-linux-x64.deb) · [Linux ARM64 DEB](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.2.0/Togedoc-Harness-1.15.0-linux-arm64.deb)

**Harness Community 1.2.0** 使用独立配置，可与原版并存。

[macOS 通用 DMG](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.2.0/Togedoc-Harness-Community-1.2.0-macOS-universal.dmg) · [Windows x64 EXE](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.2.0/Togedoc-Harness-Community-1.2.0-Windows-x64.exe) · [Windows x64 免安装 ZIP](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.2.0/Togedoc-Harness-Community-1.2.0-Windows-x64.zip)

安装后可以直接编辑本机文件。进入「团队空间」填写组织站点，确认后再登录。两种版本共用新版工作台、白板与统一编辑器，支持四种语言、深色模式与自定义菜单。组织可通过 `TOGEDOC_TEAM_ORIGIN` 锁定服务器，也可以[在自己的网站提供安装包](https://github.com/HaoyeShen/Togedoc-Self-Hosted/blob/v1.2.0/docs/DEPLOYMENT.md#由本站提供-harness-安装包)。

macOS 应用采用临时签名，PKG 无发行商签名，未经 Apple 公证。Windows 文件未做发行商代码签名。部署前请核对来源与校验值，按组织要求签名和分发。
