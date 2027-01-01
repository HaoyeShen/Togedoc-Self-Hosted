# Togedoc 自部署版 · 快速开始

安装包内含网页、Python 服务、管理控制台和运行环境。解压到普通用户有写权限的目录。运行时无须联网下载程序，无须安装 Node.js、Docker 或数据库。

| 操作 | Linux / macOS | Windows PowerShell |
| --- | --- | --- |
| 启动，保持窗口打开 | `./togedoc start` | `.\togedoc.cmd start` |
| 获取组织控制台一次性授权码 | `./togedoc console` | `.\togedoc.cmd console` |
| 在另一个终端生成一个邀请码 | `./togedoc invite` | `.\togedoc.cmd invite` |
| 检查是否启动成功 | `./togedoc health` | `.\togedoc.cmd health` |

1. 在本机访问 [http://127.0.0.1:5180](http://127.0.0.1:5180)，选择「创建账号」，输入自己刚生成的单次邀请码和图片中的数字。邀请码七天内有效。
2. 可在原版 Harness 或 Harness Community 中进入「团队空间」，输入同一地址。未连接时可直接编辑本地文件。
3. 供其他电脑使用时，请复制 `config.example.toml` 为 `config.toml`，设置自己的 HTTPS 站点 `APP_ORIGIN`，在同机反向代理中转发 HTTP 和 WebSocket。重启后所有成员使用该站点的地址。每台设备的 127.0.0.1 都指向自己。
4. 关闭程序可在运行窗口按 Ctrl+C。备份时先停止服务，完整备份 `data/` 和 `config.toml`。升级时解压到新目录，使用原来的数据目录和配置，始终只运行一个服务进程。

访问本机 `http://127.0.0.1:5180/admin/` 或组织站点下的 `/admin/`，使用服务器上 `console` 命令刚生成的授权码登录。仅最新授权码有效，限五分钟内使用一次。管理会话最长三十分钟。执行 `console --revoke-all` 可撤销全部网页管理会话和授权码。用户注册不会自动授予站点管理权限。

如果需要独立的管理工具，可另外配对。在系统对应的离线包中，用 `./togedoc owner --site http://127.0.0.1:5180 public` 生成管理公钥，在服务器执行 `./togedoc pair 公钥`，重启服务，在管理电脑执行 `./togedoc owner --site http://127.0.0.1:5180 pair 指纹`，然后用相同前缀加 `status` 或 `invite`。Windows 将 `./togedoc` 换成 `.\togedoc.cmd`。如果管理电脑和服务器分开，请把示例中的本机地址换成组织站点的 HTTPS 地址。请妥善保管管理电脑上的私钥。

线上部署、管理、安装包分发及备份步骤见离线包根目录的 `DEPLOYMENT.md`。在源码仓库中，这份手册位于 `docs/DEPLOYMENT.md`。
