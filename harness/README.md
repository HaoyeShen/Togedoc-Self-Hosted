# Togedoc Harness Community

可直接本地使用的 Windows 和 macOS 编辑器。支持文档、表格、演示文稿、思维导图、Python，以及按需配置的 Agent。桌面端、网页端与服务端源码使用同一 [ISC 许可证](../LICENSE)。

## 连接自己的组织

1. 安装 Community 版。它有独立的应用标识、配置目录和链接协议。首次启动不会预选服务器，也不会继承其他发行版的连接。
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

- 在 macOS 上执行 `npm run package:mac`。需要系统自带的 sips、iconutil、codesign 和 hdiutil。输出含 arm64、x86_64 的通用 DMG。
- 在 Windows 上执行 `npm run package:windows` 生成 x64 免安装 ZIP。生成安装程序还需安装 NSIS 3，并先在 PowerShell 设置 `$env:MAKENSIS = 'C:\Program Files (x86)\NSIS\makensis.exe'`，再执行同一命令。

生成文件位于 harness/dist/。默认 macOS 仅做本机临时签名，Windows 没有发行商代码签名。组织可自行签名后[通过本组织网站分发](../docs/DEPLOYMENT.md#由本站提供-harness-安装包)。不要关闭系统安全检查来安装来源不明的程序。
