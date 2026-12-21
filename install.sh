#!/usr/bin/env bash
set +x
set -Eeuo pipefail
umask 077
die(){ printf '%s\n' "$*" >&2; exit 1; }
step(){ printf '\n\033[1;37m  ONION VM  /  %s\033[0m\n' "$*"; }
parse_token(){
  local raw=$1 match
  raw=${raw//$'\r'/}
  raw=${raw//$'\e[200~'/}
  raw=${raw//$'\e[201~'/}
  raw=${raw#"${raw%%[![:space:]]*}"}
  raw=${raw%"${raw##*[![:space:]]}"}
  match="(^|[[:space:]])(--token(=|[[:space:]]+)|service[[:space:]]+install[[:space:]]+|TUNNEL_TOKEN=)[\"']?([A-Za-z0-9_+/-]+={0,2})[\"']?([[:space:]]|$)"
  if [[ $raw =~ $match ]]; then raw=${BASH_REMATCH[4]}; fi
  raw=${raw#\"}; raw=${raw%\"}; raw=${raw#\'}; raw=${raw%\'}
  [[ $raw =~ ^eyJ[A-Za-z0-9_+/-]{32,}={0,2}$ ]] || return 1
  printf '%s' "$raw"
}
prompt_tunnel(){
  local raw
  token=
  printf '%s\n' '  Paste the tunnel token, service install command or --token command.' '  Visible input. Use a private terminal. Press Enter on an empty line to skip.'
  while true; do
    printf '  Tunnel › '
    IFS= read -r raw || return 0
    if [[ -z ${raw//[[:space:]]/} ]]; then echo '  Skipped. Configure later under Networking.'; return 0; fi
    if token=$(parse_token "$raw"); then
      printf '  Received %d characters · ending %s. Connection checked after startup.\n' "${#token}" "${token: -4}"
      return 0
    fi
    echo '  Format not recognized. Use a Cloudflare Tunnel connector token, not an API key. Try again.'
  done
}
check_release(){
  local f
  for f in package.json package-lock.json Dockerfile ops/{binaries.sh,releases.json,drive.py,activate.sh,recover.py,release.py,extract.py,control.sh,setup.sh} server.js lib/{cloud,db,ptyManager,fileManager,tunnelManager,engine,auth,scheduler}.js public/{cloud.js,index.html,app.js,styles.css,utilities.css}; do
    [[ -s $1/$f ]] || die "Incomplete release ($f missing). Install after backend and UI are published."
  done
}
[[ ${BASH_SOURCE[0]} == "$0" ]] || return 0
[[ $(uname -s) == Linux ]] || die 'Linux required'
case $(uname -m) in
  x86_64) arch=amd64 ;;
  aarch64|arm64) arch=arm64 ;;
  *) die 'Supported architectures are amd64 and arm64' ;;
esac
step "01  ·  Download and check release"
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
url=https://codeload.github.com/notmronionYT/onionbot/tar.gz/refs/heads/onion-vm
curl -fsSL --retry 3 --proto '=https' --proto-redir '=https' "$url" -o "$tmp/src.tgz"
mkdir "$tmp/src"
tar -xzf "$tmp/src.tgz" -C "$tmp/src" --strip-components=1
check_release "$tmp/src"
base=$HOME/.local/share/onion-vm
cli=$HOME/.local/bin/onion-vm
recover=$HOME/start-onion-vm.sh
if (( EUID == 0 )); then
  base=/opt/onion-vm
  cli=/usr/local/bin/onion-vm
  recover=/root/start-onion-vm.sh
fi
for path in "$base" "$cli" "$recover"; do
  [[ ! -e $path && ! -L $path ]] || die "Existing path $path. Use the existing recovery script or back up and relocate first."
done
step "02  ·  System tools and backup engine"
run=()
if (( EUID == 0 )); then
  export DEBIAN_FRONTEND=noninteractive
  if command -v apt-get >/dev/null; then
    apt-get update
    apt-get install -y --no-install-recommends ca-certificates restic rclone bubblewrap procps libarchive-tools git curl wget unzip zip tar gzip bzip2 xz-utils p7zip-full unar build-essential sqlite3 python3 python3-venv python3-pip util-linux passwd coreutils

  elif command -v apk >/dev/null; then
    apk add --no-cache ca-certificates restic rclone bubblewrap procps libarchive bash git curl wget unzip zip tar gzip bzip2 xz 7zip build-base sqlite python3 py3-pip py3-virtualenv nodejs npm util-linux util-linux-misc coreutils

  else
    die 'Automatic system package setup requires apt or apk. Use an unprivileged account with dependencies installed.'
  fi
fi
step "03  ·  Cloudflare connector"
mkdir "$tmp/bin"
source "$tmp/src/ops/binaries.sh"
connector=ready
if ! install_panel_binary cloudflared "$arch" "$tmp/bin" "$tmp/src"; then
  connector=missing
  echo '  Connector unavailable. Continuing locally. After installation run onion-vm tunnel to retry.'
fi
if ! install_panel_binary restic "$arch" "$tmp/bin" "$tmp/src"; then
  echo '  Backup engine unavailable. Run onion-vm repair before using backups.'
fi
step "04  ·  Public access"
token= warp=no
if [[ -t 0 || -t 1 ]] && { true </dev/tty; } 2>/dev/null; then
  if [[ $connector == ready ]]; then prompt_tunnel </dev/tty; fi
  read -rp '  Enable WARP and accept https://www.cloudflare.com/application/terms/ ? [y/N] ' answer </dev/tty || answer=no
  [[ $answer != [yY] && $answer != yes ]] || warp=yes
fi
step "05  ·  Panel account and runtime"
if (( EUID == 0 )); then
  if command -v apt-get >/dev/null; then
    useradd -r -U -M -d "$base" -s /bin/false onionvm
  else
    adduser -S -D -H -h "$base" -s /bin/false onionvm
  fi
  if command -v docker >/dev/null && timeout 8 docker info >/dev/null 2>&1 && [[ -S /var/run/docker.sock ]]; then
    echo 'Docker detected. Granting the panel Docker socket access gives it host administrator power.'
    if [[ ${ONION_ALLOW_DOCKER_GROUP:-0} == 1 ]]; then
      if command -v usermod >/dev/null; then usermod -aG docker onionvm
      else addgroup onionvm docker; fi
    else
      echo 'Using the service account permissions only. See README for Docker opt-in.'
    fi
  fi
  uid=$(id -u onionvm)
  gid=$(id -g onionvm)
  run=(setpriv --reuid="$uid" --regid="$gid" --init-groups env -i HOME="$base" USER=onionvm PATH=/usr/local/bin:/usr/bin:/bin)
else
  echo 'Non-root installation uses preinstalled OS packages.'
fi
for tool in git python3 sqlite3 zip unzip flock timeout tar wget gzip bzip2 xz make g++ ; do
  command -v "$tool" >/dev/null || die "Missing dependency $tool"
done
command -v 7z >/dev/null || command -v 7zz >/dev/null || die '7zip required'
mkdir -p "$base"
(umask 022; mkdir -p "$(dirname "$cli")")
mv "$tmp/src" "$base/app"
mkdir "$base/data"
mv "$tmp/bin" "$base/bin"
if [[ -n $token ]]; then printf '%s' "$token" > "$base/data/tunnel.token"; chmod 600 "$base/data/tunnel.token"; fi
unset token
if (( EUID == 0 )); then chown -R "$uid:$gid" "$base"; fi
{
  echo '#!/usr/bin/env bash'
  printf 'exec '
  if (( EUID == 0 )); then printf '%q ' "${run[@]}"; fi
  printf 'env PANEL_HOME=%q bash %q "$@"\n' "$base" "$base/app/ops/control.sh"
} > "$cli"
chmod 700 "$cli"
printf '#!/usr/bin/env bash\nexec %q start\n' "$cli" > "$recover"
chmod 700 "$recover"
"${run[@]}" env PANEL_HOME="$base" bash "$base/app/ops/setup.sh" "$arch" "$warp"
step "06  ·  Launch and verify"
password=$("$cli" init-admin)
[[ -n $password ]] || die 'Admin initialization failed'
"$recover" || die "Startup failed. After recovery run $cli reset-admin"
printf 'Recovery: %s\nAdmin: admin\nPassword: %s\nReset: %s reset-admin\n' "$recover" "$password" "$cli"
if [[ -s $base/data/tunnel.token ]]; then
  if curl -fsS --retry 4 --retry-connrefused --retry-delay 2 --max-time 2 http://127.0.0.1:20841/ready >/dev/null 2>&1; then
    echo '  Tunnel connected. Route your dashboard hostname to http://127.0.0.1:8080.'
  else
    echo '  Panel started. Tunnel not ready yet. Check Networking or run onion-vm tunnel.'
  fi
fi
echo '  Google Drive backup setup: onion-vm drive'
