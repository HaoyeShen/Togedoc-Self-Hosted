## Togedoc 自部署版 1.0.0

服务端和 Harness 均可自行构建。默认使用本组织的账号、文件存储、协作、验证码与管理密钥。客户端首次启动为本地模式。

| 文件 | 用途 |
| --- | --- |
| Togedoc-Server-…-linux-x64.tar.gz | Linux x86-64 离线服务 |
| Togedoc-Server-…-linux-arm64.tar.gz | Linux ARM64 离线服务 |
| Togedoc-Server-…-windows-x64.zip | Windows x64 离线服务 |
| Togedoc-Server-…-macos-arm64.tar.gz | Apple 芯片 Mac 离线服务 |
| Togedoc-Server-…-portable.zip | 已构建的网页、Python 源码与 Docker 配置，需另装运行依赖 |
| Togedoc-Harness-Community-…-macOS-universal.dmg | Intel / Apple 芯片 Mac 客户端 |
| Togedoc-Harness-Community-…-Windows-x64.exe | Windows 安装程序 |
| Togedoc-Harness-Community-…-Windows-x64.zip | Windows 免安装客户端 |

下载对应的服务端离线包并核对 SHA256SUMS。解压后执行 `./togedoc start`，再开一个终端执行 `./togedoc invite`。Windows 使用 `.\togedoc.cmd`。浏览器访问本机 127.0.0.1 的 5180 端口。组织部署、管理员配对及客户端分发见包内 DEPLOYMENT.md。

macOS 客户端为临时签名，未做 Apple 公证。Windows 文件无发行商代码签名。组织可审核源码后自行构建与签名。
