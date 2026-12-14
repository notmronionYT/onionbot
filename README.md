# Onion Bot

Multi-runtime bot hosting panel for Linux. **Part 1 is deployment infrastructure only.** The installer checks the release before installing packages. This revision intentionally exits before installation because the application is incomplete. The Compose panel build also needs the application. The standalone bot runtime target can be built now.

## Repository map

| Path | Responsibility | Stage |
| --- | --- | --- |
| install.sh | Release check, dependencies, account, recovery command | 1 |
| ops/setup.sh | Runtimes, Node dependencies, tunnel and proxy provisioning | 1 |
| ops/release.py | GitHub asset selection and digest verification | 1 |
| ops/control.sh | Health, process supervision, CLI | 1 |
| package.json, package-lock.json | npm manifest and exact dependency graph | 1 |
| Dockerfile, docker-compose.yml | Bot runtime and panel images, persistent state | 1 |
| .gitignore, .dockerignore | Keep runtime data out of Git and image context | 1 |
| tests/bootstrap.sh | Offline checks after dependency installation | 1 |
| README.md | Operator guide | 1 |
| server.js | Express, WebSocket, health, CLI, auto-start | 2 |
| lib/db.js, lib/auth.js | Node SQLite, sessions, quotas, audit | 2 |
| lib/engine.js, lib/ptyManager.js | Bot processes, isolation, terminal, metrics | 2 |
| lib/fileManager.js | Streaming chunks, file operations, archives, backups | 2 |
| lib/tunnelManager.js, lib/scheduler.js | Network controls and cron | 2 |
| public/index.html, public/app.js, public/styles.css | White-label dashboard and admin tools | 3 |

## Install after all stages are published

Use a clean amd64 or arm64 host with Bash, curl, CA certificates, tar, gzip, writable persistent storage and outbound HTTPS. On minimal Alpine first run `apk add bash curl ca-certificates tar gzip` and enter Bash. The command uses Bash process substitution.

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/notmronionYT/onionbot/main/install.sh)
```

This executes the current main branch. Review the source and deployment dependencies before granting root. Root installs use apt or apk and create a dedicated onionpanel account. The default directory is /opt/onion-panel. No sudo, systemd, ss, lsof or TUN device is required. Mount procfs and allow child processes, file locking and user switching. Restricted providers may disable these operations or terminate background jobs.

Non-root installs use ~/.local/share/onion-panel and ~/.local/bin. Put ~/.local/bin on PATH. Preinstall the system packages listed in install.sh including Python 3.9+ with venv, build tools and 7-Zip. Non-root installation cannot change system packages. On glibc hosts nvm installs Node 22. Alpine uses its packaged Node (22.16+ required) because upstream glibc binaries cannot be assumed to run on musl. Additional nvm versions on musl may need source builds. pnpm and Yarn are local to the installation. Tailwind is a development dependency. Production serves committed CSS.

The installer is for fresh installations. Existing paths are protected. If setup fails, inspect the output and preserve the data directory before retrying. Once provisioned, setup can be rerun under the panel account after removing only the failed nvm checkout and node symlink and checking existing WARP registration. Avoid registering a second account. Never share the database, token, WARP profile, bot secrets or console logs.

## Execution policy

The installer and supervisor check Docker as the effective service user. Prefer a non-root account with its own rootless Docker daemon. For a trusted dedicated host, exporting ONION_ALLOW_DOCKER_GROUP=1 before a root installation grants access to the local docker group. Treat that permission as host root access. If the service cannot reach Docker, the engine selects native mode. The runtime build must succeed before launching container bots.

```bash
docker build --target runtime -t onion-bot-runtime:local .
```

A workspace, virtual environment and working directory alone cannot contain arbitrary shell code. The backend must refuse native execution without a verified isolation boundary or explicit trusted operator policy. Never silently move untrusted Docker workloads to unrestricted host processes. Per-bot container mounts, resource limits, restart rules and native isolation belong to stage 2.

Compose is an alternative panel-only deployment. After stage 3 run `docker compose up -d --build`. This binds loopback port 8080, keeps state in the state volume and deliberately omits the Docker socket. Native execution is disabled in this profile. Run the host installer for network provisioning and process supervision. Do not run both on the same port.

## Network and recovery

Create a remotely managed Cloudflare tunnel and map its published hostname to http://127.0.0.1:8080 on this VPS. Paste a raw token or a command containing --token at the hidden prompt. The installer extracts the token without executing the command. Press Enter to skip. The supervisor reads data/tunnel.token through --token-file. Keep it mode 0600. The hostname requires DNS and ingress configuration in Cloudflare. A sleeping or offline VPS cannot serve requests.

Optional WARP requires consent, outbound connectivity, working wgcf registration and provider support. wireproxy exposes loopback HTTP port 10808 and SOCKS5 port 10809. Only proxy-aware applications use these endpoints. A container needs a separate restricted network route to reach a host proxy. The download helper rejects assets without a matching GitHub SHA-256 digest. Upstream releases and package repositories are external dependencies.

After a host restart run `bash /root/start-all.sh` as root or `bash ~/start-all.sh` for a user install. Configure the provider's startup hook to run that script if available and supported. Recovery starts the supervisor, which launches the panel and configured sidecars. Bot auto-start is the backend's responsibility. Process logs and PID files live in data. Arrange log rotation and encrypted off-host backups before public use.

The backend contract requires GET /healthz, init-admin printing a single random first password to stdout, and reset-admin invalidating old credentials. After installation use `onion-panel status` or `onion-panel reset-admin`. Store the initial password securely. Use HTTPS before signing in remotely.

## Verification

Run `npm ci` and `npm test` with Node 22.16 or later. The bootstrap checks cover Bash syntax, token handling, incomplete-release rejection, installed dependencies and Python syntax. Validate both Docker targets, tenant isolation, large uploads, quota enforcement, archive safety, authentication and tunnel recovery on disposable hosts before deploying publicly.
