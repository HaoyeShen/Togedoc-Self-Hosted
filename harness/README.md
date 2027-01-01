# Togedoc Harness 桌面客户端

适用于 Windows、macOS、Debian 和 Ubuntu 桌面的本地编辑器。支持文档、表格、演示文稿、思维导图、白板、Python，以及按需配置的 Agent。桌面端、网页端与服务端源码使用同一 [ISC 许可证](../LICENSE)。

## 选择安装包

从[同一次发行](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/tag/v1.2.0)获取安装包和 SHA256SUMS，先核对文件。请先保存所有文件、导出未同步内容并退出旧版。

- 原版 `Togedoc Harness 1.15.0` 沿用原应用标识和本机资料库。macOS 双击通用 `.pkg`，Windows x64 运行 `.exe`。Windows 默认按当前用户安装。托管设备可用 `/S` 执行静默安装。升级不会把旧云端会话交给新服务器。
- Debian / Ubuntu 桌面执行 `sudo apt install ./Togedoc-Harness-1.15.0-linux-x64.deb`。ARM64 设备换用 `linux-arm64.deb`。可从应用列表启动，或执行 `togedoc-harness`。桌面环境需具备相应系统库。无安全钥匙环时，登录信息只保留在内存中。
- Community 1.2.0 适合需要与原版并存的电脑。macOS 挂载 `.dmg`，将应用拖入「应用程序」。Windows 可安装 `.exe` 或解压 `.zip` 后运行。该版本使用独立的应用标识、配置和 `togedoc-community:` 链接协议。

## 试用编辑器

[下载离线图文指南与三个示例](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.2.0/Togedoc-Editor-Guide-1.2.0.zip)，解压后在工作台选择「导入文件」。按 `Option + /` 或 `Alt + /` 打开「查找工具」。在思维导图中试试「导出为 Office 文件」，在表格中查找「分组汇总」，在演示文稿中查找「插入可跳转目录」。

## 连接自己的组织

1. 安装所需版本。首次启动不预选服务器。客户端仅在用户连接或组织指定站点时访问该服务。
2. 不登录即可本地编辑。需要团队协作或个人云文档时，打开「团队空间」输入组织提供的 HTTPS 站点。如果服务在同一台电脑上，也可使用 `http://127.0.0.1:5180`。
3. 客户端会确认站点支持自部署 API。使用这个站点的账号登录，或按站点的注册策略创建账号。会话最长保留七天，可由服务器提前撤销。退出账号后可以切换或忘记服务器。
4. 切换前请先同步未提交的修改。忘记服务器会清除连接地址，不会删除本地文档。其他组织的会话无法用于新站点，云端副本按站点及账号隔离。

组织也可以在启动客户端的环境中设置 `TOGEDOC_TEAM_ORIGIN` 锁定站点。网页只能请求打开已有客户端，没有权限替它选择服务器。关闭第三方服务的环境中，请留空 API 配置或仅使用自己的模型。

## 从源码启动

请保留整个仓库并进入 harness 目录，使用 Node.js 24。

```sh
npm ci
npm test
npm run desktop
```

仅预览前端可用 `npm start`，然后访问 [http://127.0.0.1:4173](http://127.0.0.1:4173)。预览版默认将服务器地址和加密会话放在用户主目录的 .togedoc-harness-community 下。可通过 TOGEDOC_TEAM_STATE_DIR 更改预览配置目录。

## 制作安装包

在 `harness` 目录运行。原版使用 `--original`，Linux 默认生成原版。生成 DEB 需要 Python 3.12 或以上及 dpkg-deb，架构可通过 `TOGEDOC_ARCH=x64` 或 `TOGEDOC_ARCH=arm64` 指定。

```sh
# macOS，分别输出原版 PKG 和 Community DMG
npm run package:mac -- --original
npm run package:mac
# Linux
npm run package:linux
```

macOS 需要系统自带的 sips、iconutil、codesign、pkgbuild 和 hdiutil。Windows 需 NSIS 3，在 PowerShell 中执行以下命令。

```powershell
$env:MAKENSIS = 'C:\Program Files (x86)\NSIS\makensis.exe'
npm run package:windows -- --original
npm run package:windows
```

生成文件位于 harness/dist/。可从仓库根目录执行 `node scripts/check-desktop.mjs "应用可执行文件路径" --test-site`，Community 版再加 `--community`。该测试使用临时用户配置与本机隔离站点，验证无预设地址、错误地址不回退、接入、重载和忘记服务器。需先安装两端依赖，构建网页，并将 `PYTHON_EXECUTABLE` 指向装有服务端依赖的 Python 3.13。

默认 macOS 仅做本机临时签名，Windows 没有发行商代码签名。组织可自行签名后[通过本组织网站分发](../docs/DEPLOYMENT.md#由本站提供-harness-安装包)。不要关闭系统安全检查来安装来源不明的程序。
