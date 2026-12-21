# Onion VM · 0.4.0

Self-hosted Proxmox, EC2, website and bot dashboard for trusted operators on Linux. Express, WebSockets, SQLite, xterm.js, CodeMirror, Chart.js and locally served CSS. This is a preview release. Test on a disposable host before storing production credentials or offering public hosting.

## Install

Start with a fresh amd64 or arm64 VPS with Bash, curl, tar, gzip, CA certificates, outbound HTTPS and persistent disk. Minimal Alpine needs `apk add bash curl ca-certificates tar gzip` first, then enter Bash. Review the installer before running it as root. The command follows the onion-vm branch.

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/notmronionYT/onionbot/onion-vm/install.sh)
```

The installer checks the release before changing system packages. Root installs use apt or apk, create a dedicated onionvm user and put data under /opt/onion-vm/data. A non-root install uses ~/.local/share/onion-vm and requires the OS packages in install.sh to be installed already. Put ~/.local/bin on PATH for the user CLI. No systemd, sudo, ss, lsof or TUN device is required.

Paste the Cloudflare tunnel token or command when prompted, or press Enter. Set the published hostname in Cloudflare to target http://127.0.0.1:8080. The installer prints the login **admin** and a generated password once. Use HTTPS remotely. Without a tunnel, use SSH port forwarding from your workstation and open http://127.0.0.1:8080 locally. Do not expose the HTTP listener directly.

```bash
onion-vm status
onion-vm reset-admin
bash /root/start-onion-vm.sh
```

For a non-root install the last command is `bash ~/start-onion-vm.sh`. Call it from the provider's startup hook if available. Running it twice is safe. A sleeping VPS must wake before it can serve traffic. A fresh installer refuses to overwrite an existing account, CLI or deployment. Preserve the entire data directory, including SQLite WAL files, before maintenance. Stop the supervisor and its children before a cold copy. Do not publish tokens, database files, logs, or backups.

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

## Providers

Use a fresh host. Onion VM and the previous panel both default to port 8080. The host installation serves the admin UI on loopback 8080 and published static websites on loopback 8081. Compose only exposes the management listener.

The service reads /opt/onion-vm/onion-vm.json at runtime. Non-root operators use ~/.local/share/onion-vm/onion-vm.json. Create it as the service account with mode 0600. Configuration is optional. Omit any unused provider. The example uses fictional values. Never commit a populated configuration.

```json
{
  "providers": [
    {"name":"Cluster","type":"pve","url":"https://pve.example.org:8006","token":"operator@pve!panel=example","storage":"offsite"},
    {"name":"Mumbai","type":"ec2","region":"ap-south-1","profile":"onion"}
  ],
  "vault":{
    "repository":"s3:s3.amazonaws.com/example-bucket/onion",
    "passwordFile":"/opt/onion-vm/vault.key",
    "minutes":60,
    "environment":{"AWS_SHARED_CREDENTIALS_FILE":"/opt/onion-vm/.aws/credentials","AWS_PROFILE":"vault"}
  }
}
```

Install the AWS CLI separately for EC2. Make the named profile available under the service HOME. Grant only necessary permissions and scope changes to approved instances. Proxmox requires a trusted HTTPS certificate and a scoped API token. The integration talks directly to Proxmox. ALPM is a reference, with no ALPM server dependency. Verify the provider and machine before issuing a power request. Backups submit a Proxmox vzdump or EC2 CreateImage job. Verify completion in the provider console. EC2 AMIs may reboot an instance. Provider charges may apply. These images do not protect against losing access to the provider account. Copy recovery assets across accounts independently.

## Websites

Admins can create a static project, edit files in the Files tab and publish the draft. Each website consumes one workspace slot. Choose a dedicated domain, use DNS and point an HTTPS reverse proxy or Cloudflare published hostname at http://127.0.0.1:8081 preserving the original Host. Reserve a separate hostname for the dashboard. Configure DNS and certificates externally. Only publish public content. The last five releases are available for rollback. A restored draft needs to be published again. This service does not build application source or provision domains.

## Recovery

Choose independent storage in a separate failure domain. As the service account, generate a strong random password in the configured file, save a second copy in an external password manager and initialize the repository once with restic init using matching backend credentials, RESTIC_REPOSITORY and RESTIC_PASSWORD_FILE. Restrict repository access, keep an immutable second copy, and configure retention per host and path group. Never keep the only password on the VPS. The panel omits provider configuration, credentials and tunnel tokens from backups. Retain these separately. Bot files and application secrets are included.

Master backup takes a consistent SQLite export and reads live workspaces. Stop writers or export application databases first when consistency matters. The scheduler runs while the panel is online, with a five-minute minimum. Check the latest completed snapshot and perform regular test recoveries. A failed run or a lost host can leave changes after the last successful snapshot unrecoverable.

After loss of the panel, install a clean instance and reconnect the existing repository without initializing it again. Choose Restore a copy, or use restic restore with --verify and a fresh target. From the app directory run `python3 ops/recover.py /path/to/restored /path/to/new-data`. This validates the database and workspace inventory, logs out sessions, disables automatic starts and clears recovered schedules in the prepared copy. Keep the original snapshot. With the supervisor stopped, preserve the old data directory and move the verified copy into its place under the service account. Restart, reset the administrator password, test the projects, then re-enable schedules and routing.

For independent file backups on a managed VPS, install restic there, use a separate repository and credentials, set RESTIC_REPOSITORY, RESTIC_PASSWORD_FILE and ONION_HOST, and schedule `bash ops/vps-backup.sh /srv /etc /var/backups` with your host scheduler. Select existing directories and include database dumps. Restore these with restic on the replacement host. This is file recovery, not a bootable disk image.

## Migrating from the FastAPI ZIP

The supplied ZIP contains application code. Existing deployments store their actual data separately. Stop both installations and back up both data directories. Create the destination user. Run `python3 ops/import-legacy.py /path/to/legacy/data /path/to/new/data --legacy-owner 1 --owner admin` as the service account for each explicit owner mapping. Check RAM, disk, environment and launch commands before starting. Reinstall dependencies. No legacy passwords or sessions are migrated. The importer skips workspaces already imported by ID.

For a disposable native and encrypted recovery test, run `TEST_NATIVE=1 TEST_RESTIC=1 npm test` under a non-root account with restic and working Bubblewrap.

## Visible tunnel input and Google Drive setup

The installer verifies or downloads cloudflared before prompting. Use a private terminal. Pasted text is visible and can remain in scrollback. Paste just the tunnel token, the full service install command or a command containing --token. The installer only parses the string. It never executes the pasted command. The prompt checks the format and accepts retries. Cloudflare validates the actual credentials when connecting. Use `onion-vm tunnel` to replace the token later, or Networking for a masked field with a reveal button.

Run `onion-vm drive` in an interactive terminal. In rclone config, create a remote named drive, choose Google Drive, authorize in your own browser and exit with q. For a headless VPS follow the rclone authorization instructions on a trusted desktop. Use NEW only for a new dedicated folder. Save the vault passphrase in a separate password manager. Other rclone remotes can also be selected.

The setup defaults to hourly backups and seven retained snapshots per hostname, path group and tag. Enter 0 for manual scheduling or 0 for unlimited retention. Automatic cleanup requires at least two retained snapshots and runs after a successful backup and repository check. Cleanup may consume storage API bandwidth. Review warnings and test restores. Old host groups are retained when switching hosts. Optional absolute directories outside the service home are saved as separate VPS file snapshots. Only include readable data directories and consistent database exports. System packages, RAM, IPs, VM hardware and provider settings are not cloned.

On the destination install Onion VM, run `onion-vm drive`, reconnect to the same remote folder with the original password and leave NEW blank. Select manual scheduling until migration is finished. In Master backup choose Restore a copy for a Panel snapshot. Stop bots and run the exact `onion-vm activate restored-...` command displayed after verification. The current data is retained in a recovery directory. Activation preserves the destination tunnel token and resets sessions, auto-start and schedules. Recheck credentials and DNS, enable jobs and configure scheduling again. Restore VPS files separately, review the verified copy and place the files in the correct directories with appropriate ownership. Keep the previous machine until recovery is confirmed.

Appearance controls include the Graphite palette, custom canvas and card colors, background image URL or upload, wallpaper darkness, logo, favicon, links, footer and announcement. Branding assets are visible before authentication. Use only public images.

### Shared VPS download recovery

The installer uses versioned release URLs and SHA-256 values from ops/releases.json. It makes no GitHub API discovery requests for cloudflared, wgcf, wireproxy or restic. On older systems including Ubuntu 20.04, restic below 0.14 is supplemented by a newer binary in the panel account's bin directory. System binaries are left untouched.

If the connector cannot be downloaded, setup continues locally without asking for a token. Run `onion-vm tunnel` to fetch the connector and enter the token later. Use `onion-vm repair` to retry both connector and backup binary provisioning. A provider must allow outbound downloads from GitHub release assets. Network access and namespace permissions vary on container hosts.

### Resuming an interrupted Step 05

Rerun the installer on the same VPS as the original user. It recognizes an interrupted pre-database setup by its two launchers and application layout, preserves the existing data and connector files, and refreshes only the runtime setup script and launchers. Review the WARP prompt again. Optional WARP provisioning failures leave the dashboard available. An existing database or supervisor lock prevents this recovery path.

The installer probes the service identity before runtime installation. If setpriv cannot switch groups it tries the standard Linux setgid and setuid calls, checks real, effective and saved IDs and rejects unexpected groups. If neither method works, use an actual non-root provider login with a writable home and preinstalled packages, or a VPS permitting a dedicated service identity. This does not grant Docker or user namespace access. Run `bash tests/resume.sh` to exercise the interrupted-layout fixture under a regular user.

### Managed container shells

Some providers present a root prompt while Linux runs the process as an unprivileged account. On these hosts the installer can reuse the kernel identity after checking /proc/self/status. All real, effective, saved and filesystem IDs must agree, UID and GID must be nonzero, group 0 must be absent and the process must have no effective, permitted, inheritable or ambient capabilities. The generated launcher checks the same account and groups every time. This mode disables native bot execution. A usable Docker daemon is required for bot processes in this mode. The dashboard, static sites and backups can be used separately.

If service switching also fails, the installer prints numeric identity diagnostics. A genuine root-only environment without identity switching requires a non-root provider shell or a different VPS. Never publish tokens, admin passwords or full environment dumps. Run bash tests/identity.sh for the guard regression checks.
