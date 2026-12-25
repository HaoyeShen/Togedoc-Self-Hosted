# Togedoc Self-Hosted

Run your own collaborative workspace with the included web editors, Python server, local administrator console and Harness desktop application. All project source is distributed under [ISC](../LICENSE). Your deployment has its own database, documents, identities, secrets and administrator pairing. It requires no vendor account, license server or upstream document service.

## Quick start

Download a matching **Togedoc-Server** archive from [Releases](https://github.com/HaoyeShen/Togedoc-Self-Hosted/releases/latest). Check SHA256SUMS and extract it into a writable folder. Linux x64 and arm64, Windows x64 and macOS arm64 packages include Python and the prebuilt web UI.

Run `./togedoc start` and in a second terminal use `./togedoc invite`. On Windows use `.\togedoc.cmd` instead. Visit [http://127.0.0.1:5180](http://127.0.0.1:5180). Select 创建账号 to register. Each invitation is valid once for seven days. The UI is primarily Simplified Chinese.

From the repository root, Docker Compose is another option.

```sh
cp .env.example .env
docker compose up -d --build --wait
docker compose exec -T togedoc python -m python_server.manage invite
```

The portable ZIP includes the prebuilt web UI and server source. Use Docker Compose or install Python 3.13 and the packages listed in python_server/requirements.lock. Builds need access to the dependencies. For an offline install, choose the archive named for the target operating system and CPU. A server must run as a single process with its own persistent data directory. Stop it before backing up the entire directory and retain credentials separately. Never share the SQLite volume between replicas.

## Organization access

Set APP_ORIGIN to the public HTTPS origin of **your** site in .env for Compose, or config.toml for standalone packages. Put a reverse proxy in front of 127.0.0.1:5180 with WebSocket upgrade support. Replace any inbound X-Real-IP header and trust only your proxy's address in TRUSTED_PROXIES. The [deployment guide](DEPLOYMENT.md) includes an Nginx example.

The first registered user is an ordinary site member. On an administrator computer, run `./togedoc owner --site https://docs.example.org public`. On the server run `./togedoc pair PUBLIC_KEY` or `docker compose exec -T togedoc python -m python_server.manage pair PUBLIC_KEY`. Restart the service, then on the administrator computer run `./togedoc owner --site https://docs.example.org pair FINGERPRINT` and `./togedoc owner --site https://docs.example.org status`. Substitute your own origin in each command. Protect the local keys in ~/.togedoc-owner/.

Harness Community starts with local files only. Choose 团队空间 and enter your server origin to use cloud and team editing. Administrators can pin TOGEDOC_TEAM_ORIGIN. Website downloads use only installers uploaded by an administrator to that instance.

Email delivery, GitHub login and AI models are optional. The default email identifier is not verified. Keep invitation-only registration unless you have configured a suitable verification policy. No external identity provider is required to use local accounts.
