#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/.."
source install.sh
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
base=$work/home/.local/share/onion-vm
cli=$work/home/.local/bin/onion-vm
recover=$work/home/start-onion-vm.sh
mkdir -p "$base"/{data,app/ops,bin} "$(dirname "$cli")" "$work/mock"
cp ops/control.sh ops/setup.sh "$base/app/ops/"
cp package.json "$base/app"
echo "exec env PANEL_HOME=$base bash $base/app/ops/control.sh" >"$cli"
printf '#!/usr/bin/env bash\nexec %s start\n' "$cli" >"$recover"
chmod 700 "$recover" "$cli"
echo preserved >"$base/data/tunnel.token"
can_resume
touch "$base/data/panel.sqlite"
if can_resume; then exit 1; fi
rm "$base/data/panel.sqlite"
if (( EUID != 0 )); then
  # Model a denied setpriv without granting this test any privileges.
  printf '#!/bin/sh\nexit 1\n' >"$work/mock/setpriv"
  chmod +x "$work/mock/setpriv"
  export PATH="$work/mock:$PATH"
  service_runner "$EUID" "$(id -g)"
  [[ $("${run[@]}" /usr/bin/id -u) == "$EUID" ]]
  if (service_runner "$EUID" 0) 2>/dev/null; then exit 1; fi
  if (service_runner "$((EUID+1))" "$(id -g)") >/dev/null 2>&1; then exit 1; fi
  # Supply a local runtime fixture and exercise resume through the real CLI.
  cp -r lib public server.js "$base/app/"
  ln -s "$PWD/node_modules" "$base/app/node_modules"
  cat >"$work/mock/curl" <<'MOCK'
#!/bin/bash
if [[ $* == *ops/setup.sh* ]]; then
  printf 'test "$PANEL_HOME" = "%s"\n' "$EXPECTED" > "${!#}"
else
  exec /usr/bin/curl "$@"
fi
MOCK
  chmod +x "$work/mock/curl"
  # Keep test HTTP listener separate from existing services.
  port=$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')
  sed -i "s/8080/$port/g" "$base/app/ops/control.sh"
  trap 'if [[ -s $base/data/supervisor.pid ]]; then kill "$(cat "$base/data/supervisor.pid")" || true; sleep 2; fi; rm -rf "$work"' EXIT
  HOME="$work/home" EXPECTED="$base" bash install.sh </dev/null >"$work/output" 2>&1 || { tail -5 "$work/output" | grep -v Password; exit 1; }
  [[ -s $base/data/panel.sqlite && $(cat "$base/data/tunnel.token") == preserved ]]
  grep -q 'Resume unfinished' "$work/output"
  "$cli" status
  if HOME="$work/home" bash install.sh </dev/null >"$work/repeat" 2>&1; then exit 1; fi
fi
echo 'Resume and existing database protection passed'
