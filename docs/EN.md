# Togedoc Self-Hosted

Run your own collaborative workspace with the included web editors, Python server, local administrator console and Harness desktop application. All project source is distributed under [ISC](../LICENSE). Your deployment has its own database, documents, identities, secrets and administrator pairing. It requires no vendor account, license server or upstream document service.

## Try the editors

[Download the offline Chinese guide and three sample files](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.2.0/Togedoc-Editor-Guide-1.2.0.zip). Extract the ZIP, then open the HTML guide or import the sample files from the workspace. Use `Option + /` on macOS or `Alt + /` on Windows and Linux to find a command. Turn mind map branches into editable slides or spreadsheets, summarize selected rows in a new worksheet, or create a deck from an outline. Grouped summaries are snapshots. Regenerate them when the source data changes.

## Install a Linux organization server

Download the [universal offline installer](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/download/v1.2.0/Togedoc-Server-1.2.0-Linux-Setup.run) and SHA256SUMS. Verify the installer before running it. Both x86-64 and ARM64 are included. Use a systemd host with glibc 2.28 or newer.

```sh
sha256sum -c SHA256SUMS --ignore-missing
sudo sh ./Togedoc-Server-1.2.0-Linux-Setup.run
sudo togedoc doctor
sudo togedoc console
```

Visit [the local admin console](http://127.0.0.1:5180/admin/) on the host, or forward the port using `ssh -L 5180:127.0.0.1:5180 user@host`. Sign in with the last line printed by the console command. The newest code works once for five minutes. Sessions last up to thirty minutes. Revoke all active codes and console sessions with `sudo togedoc console --revoke-all`. Manage invitations, registration, accounts, quotas, maintenance mode and database backups here. Keep separate backups of the full data directory, attachments and settings.

The service runs as `togedoc`, starts at boot and binds to loopback by default. To serve your team, configure `APP_ORIGIN` and `ORGANIZATION_NAME` in `/etc/togedoc/config.toml`, set up HTTPS and WebSockets, then run `sudo togedoc restart`. Stop the service before backing up `/var/lib/togedoc` and `/etc/togedoc`. You can also install the matching Server DEB with `sudo apt install ./Togedoc-Server-1.2.0-linux-x64.deb` or use its arm64 counterpart. Use the same package type for upgrades.

## Standalone archives and Compose

Download a matching **Togedoc-Server** archive from [Releases](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/latest). Check SHA256SUMS and extract it into a writable folder. Linux x64 and arm64, Windows x64 and macOS arm64 packages include Python and the prebuilt web UI.

Run `./togedoc start` and in a second terminal use `./togedoc invite`. On Windows use `.\togedoc.cmd` instead. Visit [http://127.0.0.1:5180](http://127.0.0.1:5180). Select 创建账号 to register. Each invitation is valid once for seven days. The web workspace and the admin console support English, Simplified Chinese, Traditional Chinese and Japanese. Run `./togedoc console` to access `/admin/`.

From the repository root, Docker Compose is another option.

```sh
cp .env.example .env
docker compose up -d --build --wait
docker compose exec -T togedoc python -m python_server.manage console
docker compose exec -T togedoc python -m python_server.manage invite
```

The portable ZIP includes the prebuilt web UI and server source. Use Docker Compose or install Python 3.13 and the packages listed in python_server/requirements.lock. Builds need access to the dependencies. For an offline install, choose the archive named for the target operating system and CPU. A server must run as a single process with its own persistent data directory. Stop it before backing up the entire directory and retain credentials separately. Never share the SQLite volume between replicas.

## Organization access

Set APP_ORIGIN to the public HTTPS origin of **your** site in .env for Compose, or config.toml for standalone packages. Put a reverse proxy in front of 127.0.0.1:5180 with WebSocket upgrade support. Replace any inbound X-Real-IP header and trust only your proxy's address in TRUSTED_PROXIES. The [deployment guide](DEPLOYMENT.md) includes an Nginx example.

The first registered user is an ordinary site member. For the optional paired management tool on an administrator computer, run `./togedoc owner --site https://docs.example.org public`. On the server run `./togedoc pair PUBLIC_KEY` or `docker compose exec -T togedoc python -m python_server.manage pair PUBLIC_KEY`. Restart the service, then on the administrator computer run `./togedoc owner --site https://docs.example.org pair FINGERPRINT` and `./togedoc owner --site https://docs.example.org status`. Substitute your own origin in each command. Protect the local keys in ~/.togedoc-owner/.

The original Harness 1.15.0 uses the existing application identity and local library. Close the old app and back up local files before installing the universal macOS PKG, Windows x64 EXE or Linux x64/arm64 DEB. Community 1.2.0 has a separate profile for side-by-side use. macOS apps use ad hoc signatures and are not notarized. Windows installers have no publisher signature.

Both clients start with local files only. Choose 团队空间 and enter your server origin to use cloud and team editing. Administrators can pin TOGEDOC_TEAM_ORIGIN. Website downloads use only installers uploaded by an administrator to that instance.

Email delivery, GitHub login and AI models are optional. The default email identifier is not verified. Keep invitation-only registration unless you have configured a suitable verification policy. No external identity provider is required to use local accounts.
