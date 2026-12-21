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
# Only resume the known pre-database installation layout. Never source files
# from the service-owned directory in a root process.
can_resume(){
  [[ -d $base && ! -L $base && -d $base/data && ! -L $base/data &&
     -d $base/app && ! -L $base/app && -f $base/app/ops/control.sh &&
     -f $base/app/ops/setup.sh && -f $base/app/package.json &&
     ! -e $base/data/panel.sqlite && ! -L $base/data/panel.sqlite &&
     ! -e $base/data/controller.lock &&
     -f $cli && ! -L $cli && -f $recover && ! -L $recover ]] || return 1
  [[ $(stat -c %u "$cli") == "$EUID" && $(stat -c %u "$recover") == "$EUID" ]] || return 1
  grep -Fq -- "$base/app/ops/control.sh" "$cli" && grep -Fq -- "$cli start" "$recover"
}
# Some hosted shells report uid 0 through libc while the kernel has already
# assigned a single unprivileged identity. Verify that identity on every exec.
container_guard(){
  cat <<'PY'
import os, sys

def identity():
    with open("/proc/self/status", encoding="ascii", errors="replace") as stream:
        info = dict(line.split(":", 1) for line in stream if ":" in line)
    uids = tuple(map(int, info["Uid"].split()))
    gids = tuple(map(int, info["Gid"].split()))
    groups = sorted(map(int, info["Groups"].split()))
    if len(uids) != 4 or len(gids) != 4 or len(set(uids)) != 1 or len(set(gids)) != 1:
        raise ValueError("mixed real/effective/saved/filesystem IDs")
    if min(uids + gids) <= 0 or 0 in groups:
        raise ValueError("kernel reports UID 0, GID 0 or supplementary group 0")
    if any(int(info[k], 16) for k in ("CapEff", "CapPrm", "CapInh", "CapAmb")):
        raise ValueError("kernel reports retained capabilities")
    return str(uids[0]) + ":" + str(gids[0]) + ":" + ",".join(map(str, groups))

try:
    actual = identity()
    if sys.argv[1] == "probe":
        print(actual)
    else:
        if sys.argv[1] != actual:
            raise ValueError("kernel identity changed since setup")
        os.chdir("/")
        os.execv(sys.argv[2], sys.argv[2:])
except (OSError, ValueError, KeyError) as exc:
    sys.exit("Container identity check: " + str(exc))
PY
}
kernel_runner(){
  local guard principal
  guard=$(container_guard)
  principal=$(/usr/bin/python3 -I -S -c "$guard" probe) || return 1
  run=(/usr/bin/python3 -I -S -c "$guard" "$principal" /usr/bin/env -i HOME="$base" USER=onionvm PATH=/usr/local/bin:/usr/bin:/bin ALLOW_NATIVE_EXEC=0)
  "${run[@]}" /bin/true || return 1
  echo "  Managed container · verified kernel identity ${principal%:*}."
  echo '  Native bot execution is disabled in this mode. Use a usable Docker engine for bots.'
}
service_runner(){
  local uid=$1 gid=$2
  [[ $uid =~ ^[1-9][0-9]*$ && $gid =~ ^[1-9][0-9]*$ ]] || die 'Invalid onionvm service identity'
  # Embed this in the root-owned launcher, not the service-owned app tree.
  local drop
  drop=$(cat <<'PY'
import os, sys
uid, gid = map(int, sys.argv[1:3])
try:
    groups = set(os.getgrouplist("onionvm", gid))
    if 0 in groups:
        raise RuntimeError("onionvm must not belong to group 0")
    if set(os.getgroups()) != groups:
        try:
            os.setgroups(sorted(groups))
        except PermissionError:
            if not set(os.getgroups()).issubset(groups):
                raise
    os.setgid(gid)
    os.setuid(uid)
    if os.getresuid() != (uid,)*3:
        raise RuntimeError("UID mismatch: expected %d, got %s" % (uid, os.getresuid()))
    if os.getresgid() != (gid,)*3:
        raise RuntimeError("GID mismatch: expected %d, got %s" % (gid, os.getresgid()))
    if not set(os.getgroups()).issubset(groups):
        raise RuntimeError("Unexpected supplementary groups: %s" % os.getgroups())
    os.chdir("/")
    os.execv(sys.argv[3], sys.argv[3:])
except (OSError, RuntimeError) as exc:
    sys.exit("Cannot switch to onionvm: "+str(exc))
PY
)
  local clean=(/usr/bin/env -i HOME="$base" USER=onionvm PATH=/usr/local/bin:/usr/bin:/bin)
  run=(setpriv --reuid="$uid" --regid="$gid" --init-groups "${clean[@]}")
  if ! "${run[@]}" /bin/sh -c 'test "$(id -u)" = "$1" && test "$(id -g)" = "$2"' sh "$uid" "$gid" 2>/dev/null; then
    echo '  setpriv unavailable. Checking standard setgid/setuid service launch.'
    run=(/usr/bin/python3 -I -S -c "$drop" "$uid" "$gid" "${clean[@]}")
    "${run[@]}" /bin/sh -c 'test "$(id -u)" = "$1" && test "$(id -g)" = "$2"' sh "$uid" "$gid" ||
      { awk '/^(Uid|Gid|Groups|CapEff|CapPrm):/{print}' /proc/self/status >&2; die 'No verified service identity. Use a non-root provider shell with a writable HOME. No root panel started.'; }
  fi
  echo "  Verified onionvm service identity ($uid:$gid)"
}
[[ ${BASH_SOURCE[0]} == "$0" ]] || return 0
[[ $(uname -s) == Linux ]] || die 'Linux required'
case $(uname -m) in
  x86_64) arch=amd64 ;;
  aarch64|arm64) arch=arm64 ;;
  *) die 'Supported architectures are amd64 and arm64' ;;
esac
base=$HOME/.local/share/onion-vm
cli=$HOME/.local/bin/onion-vm
recover=$HOME/start-onion-vm.sh
if (( EUID == 0 )); then
  base=/opt/onion-vm
  cli=/usr/local/bin/onion-vm
  recover=/root/start-onion-vm.sh
fi
resume=no
run=()
token=
warp=no
if can_resume; then
  resume=yes
  step "05  ·  Resume unfinished installation"
  echo "  Keeping the existing workspace, tunnel credentials and downloaded tools."
  setup=$(mktemp)
  trap 'rm -f -- "$setup"' EXIT
  curl -fsSL --retry 3 --proto '=https' --proto-redir '=https' https://raw.githubusercontent.com/notmronionYT/onionbot/onion-vm/ops/setup.sh -o "$setup"
  bash -n "$setup"
  if [[ ${ONION_WARP:-} == no ]]; then
    warp=no
  elif [[ -s $base/data/wgcf-account.toml || ${ONION_WARP:-} == yes ]]; then
    warp=yes
  elif [[ -t 0 || -t 1 ]] && { true </dev/tty; } 2>/dev/null; then
    read -rp '  Enable WARP and accept https://www.cloudflare.com/application/terms/ ? [y/N] ' answer </dev/tty || answer=no
    [[ $answer != [yY] && $answer != yes ]] || warp=yes
  fi
else
  for path in "$base" "$cli" "$recover"; do
    [[ ! -e $path && ! -L $path ]] || die "Existing path $path. Use the existing recovery script or back up and relocate first."
  done
  step "01  ·  Download and check release"
  tmp=$(mktemp -d)
  trap 'rm -rf -- "$tmp"' EXIT
  url=https://codeload.github.com/notmronionYT/onionbot/tar.gz/refs/heads/onion-vm
  curl -fsSL --retry 3 --proto '=https' --proto-redir '=https' "$url" -o "$tmp/src.tgz"
  mkdir "$tmp/src"
  tar -xzf "$tmp/src.tgz" -C "$tmp/src" --strip-components=1
  check_release "$tmp/src"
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
fi
if (( EUID == 0 )); then
  if id onionvm >/dev/null 2>&1; then
    [[ $(awk -F: '$1=="onionvm"{print $6":"$7}' /etc/passwd) == "$base:/bin/false" ]] || die "Unexpected onionvm account. Existing account left untouched."
  elif command -v apt-get >/dev/null; then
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
  # Probe only from the original process, never trust an incomplete UID switch.
  if /usr/bin/python3 -I -S -c "$(container_guard)" probe >/dev/null 2>&1; then
    kernel_runner || die "Cannot verify provider account"
  else
    service_runner "$uid" "$gid"
  fi
else
  echo 'Non-root installation uses preinstalled OS packages.'
fi
if [[ $resume == no ]]; then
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
else
  "${run[@]}" /bin/sh -c 'test -w "$1/data" && test -r "$1/app/ops/control.sh"' sh "$base" || die "Service account cannot access existing files."
fi
launcher=$(mktemp "$cli.XXXXXXXX")
{
  echo '#!/usr/bin/env bash'
  printf 'exec '
  if (( EUID == 0 )); then printf '%q ' "${run[@]}"; fi
  printf 'env PANEL_HOME=%q bash %q "$@"\n' "$base" "$base/app/ops/control.sh"
} > "$launcher"
chmod 700 "$launcher"
mv -f "$launcher" "$cli"
printf '#!/usr/bin/env bash\nexec %q start\n' "$cli" > "$recover"
chmod 700 "$recover"
if [[ $resume == yes ]]; then
  "${run[@]}" env PANEL_HOME="$base" bash -c 'set -e; temp=$(mktemp "$PANEL_HOME/app/ops/setup.XXXXXX"); cat >"$temp"; mv "$temp" "$PANEL_HOME/app/ops/setup.sh"' <"$setup"
fi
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
