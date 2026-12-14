# Onion Bot · 0.2.0

Self-hosted bot dashboard for trusted operators on Linux. Express, WebSockets, SQLite, xterm.js, CodeMirror, Chart.js and locally served CSS. This is a preview release. Test on a disposable host before storing production credentials or offering public hosting.

## Install

Start with a fresh amd64 or arm64 VPS with Bash, curl, tar, gzip, CA certificates, outbound HTTPS and persistent disk. Minimal Alpine needs `apk add bash curl ca-certificates tar gzip` first, then enter Bash. Review the installer before running it as root. The command follows main.

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/notmronionYT/onionbot/main/install.sh)
```

The installer checks the release before changing system packages. Root installs use apt or apk, create a dedicated onionpanel user and put data under /opt/onion-panel/data. A non-root install uses ~/.local/share/onion-panel and requires the OS packages in install.sh to be installed already. Put ~/.local/bin on PATH for the user CLI. No systemd, sudo, ss, lsof or TUN device is required.

Paste the Cloudflare tunnel token or command when prompted, or press Enter. Set the published hostname in Cloudflare to target http://127.0.0.1:8080. The installer prints the login **admin** and a generated password once. Use HTTPS remotely. Without a tunnel, use SSH port forwarding from your workstation and open http://127.0.0.1:8080 locally. Do not expose the HTTP listener directly.

```bash
onion-panel status
onion-panel reset-admin
bash /root/start-all.sh
```

For a non-root install the last command is `bash ~/start-all.sh`. Call it from the provider's startup hook if available. Running it twice is safe. A sleeping VPS must wake before it can serve traffic. A fresh installer refuses to overwrite an existing account, CLI or deployment. Preserve the entire data directory, including SQLite WAL files, before maintenance. Stop the supervisor and its children before a cold copy. Do not publish tokens, database files, logs, or backups.

## Execution model

- The installer and supervisor check Docker under the service identity. For a dedicated host, explicitly export ONION_ALLOW_DOCKER_GROUP=1 before root installation to grant the service Docker group membership. This grants host administrator power. Prefer a dedicated rootless daemon with a correctly mapped workspace UID. Validate mounts and limits with your daemon.
- Docker runs one read-only runtime image per bot with a writable /work bind mount, CPU, memory and PID limits. Build with `docker build --target runtime -t onion-bot-runtime:local .`. The panel controls restart behavior. After a panel crash, marked containers are reconciled before workspaces reopen. Only auto-start bots return after panel restart.
- Native execution requires a non-root account, procfs, Bubblewrap and working unprivileged namespaces. It mounts runtime files read-only, isolates processes and mounts the bot workspace at /work. The host network is shared. Test `bwrap --unshare-all --share-net --ro-bind / / true` under the service account. If blocked, use Docker or a host allowing namespaces. The panel never falls back to an unrestricted host shell.
- Native RAM and disk checks are periodic. CPU reporting uses process averages. CPU limits require Docker. Disk quotas are advisory for running programs. Temporary files, logs and backups need extra capacity. Use filesystem quotas and cgroups for hard enforcement. Network charts show host traffic to admins. Native processes can reach local services. Use trusted accounts only. Keep signup disabled on untrusted networks.
- Compose is an alternative management-only container. Run `docker compose build`, then `docker compose run --rm panel node server.js init-admin` once and `docker compose up -d`. This profile uses a persistent /data volume and intentionally has neither host Docker socket access nor native execution. Use the host installer for bot execution and tunnel provisioning.

## Using the panel

1. Open New bot. Choose an owner as admin, template, RAM, disk and CPU. Node.js, Python and Bash include starters. Binary requires uploading an executable and configuring its startup command. Discord templates expect TOKEN. Telegram templates use API_ID, API_HASH and TOKEN. Baileys requires the account pairing flow. Express and FastAPI listen inside the runtime. Public app port routing is separate.
2. Stop the bot before file operations, changing startup settings, editing environment variables or taking manual snapshots. Reopen Files after stopping. Use relative paths. Symlinks and special files are rejected. The editor supports files up to 1 MiB. For larger files use streaming transfers.
3. Files sends sequential 20 MiB requests. Pause takes effect between chunks. Reselect the same file with the same name, timestamp and size after an interruption. Cancel removes the partial file. The server checks the append offset and bot quota. It has no fixed total file-size cap beyond disk space, numeric limits and quota. Keep a separate allowance for staging and extraction. Process RSS and very large uploads have not been benchmarked.
4. ZIP, tar variants, RAR and 7z extraction use the host libarchive codecs. Encrypted archives, links and unsupported formats may fail. Extraction stages regular files and rejects conflicts. Backups include secrets and exclude top-level .git, .venv and node_modules. Reinstall packages after restoring. Store snapshots off-host.
5. Start the bot for shell access and remote imports. Use trusted HTTPS URLs. Shell sessions are separate from bot stdin. Native Node versions must be installed under the service user's NVM_DIR first. Node 22 is installed on glibc. Alpine uses distribution Node 22.16+ and may require source builds for other versions. Python uses installed interpreters. Remove .venv when switching Python versions. Docker uses the image versions.
6. Scheduled tasks use five-field UTC cron. Scheduled backups stop and restart active bots. Scheduled commands require a running bot. Monitor disk space and rotate service logs. Configure branding, support links, themes, signup and quotas under Appearance.
7. Networking stores tunnel credentials in a mode-0600 file. Cloudflare DNS and ingress are external. WARP enrollment requires accepting provider terms and working outbound UDP. HTTP 127.0.0.1:10808 and SOCKS5 127.0.0.1:10809 are optional native proxy endpoints. Only clients honoring proxy variables use them. Docker WARP routing is unavailable. Release assets require a matching GitHub SHA-256 digest.

## Development

Use Node 22.16+, Python 3.9+, libarchive, procps, coreutils, tar, zip and the dependencies listed in install.sh. Run as an ordinary user.

```bash
npm ci
npm test
TEST_NATIVE=1 node tests/integration.js
node server.js init-admin
npm start
```

The native test requires working Bubblewrap. The app defaults to ./data and loopback port 8080. Run `npm run css` to regenerate Tailwind utilities. No frontend build is needed at install time.

| Files | Responsibility |
| --- | --- |
| install.sh, ops/setup.sh, ops/control.sh, ops/release.py | Deployment, supervision and binary downloads |
| server.js, lib/auth.js, lib/db.js | HTTP API, sessions, quotas and persistence |
| lib/engine.js, lib/ptyManager.js, lib/scheduler.js | Workloads, shell, telemetry and cron |
| lib/fileManager.js, ops/extract.py | Workspace operations, streaming and snapshots |
| lib/tunnelManager.js | Tunnel and WARP lifecycle |
| public/ | Dashboard, terminal, editor and admin UI |
| tests/ | Bootstrap and integration checks |

Local tests cover native execution, API ownership checks, archive traversal rejection, upload offsets and restore. Docker, distribution-specific fresh installs, live provider credentials and large-scale multi-tenant use require independent deployment testing.
