#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$PANEL_HOME/app"
export PANEL_DATA="$PANEL_HOME/data" HOST=127.0.0.1 PORT=8080 NODE_ENV=production
export PATH="$PANEL_HOME/bin:$PANEL_HOME/node/bin:$PATH"
export NVM_DIR="$PANEL_HOME/nvm"
export ENGINE=native
if command -v docker >/dev/null && timeout 8 docker info >/dev/null 2>&1; then
  export ENGINE=docker
fi
ensure_binary(){
  local arch
  case $(uname -m) in
    x86_64) arch=amd64 ;;
    aarch64|arm64) arch=arm64 ;;
    *) return 1 ;;
  esac
  source ops/binaries.sh
  install_panel_binary "$1" "$arch" "$PANEL_HOME/bin" "$PANEL_HOME/app"
}
case ${1:-start} in
  repair) ensure_binary cloudflared; ensure_binary restic ;;
  drive) ensure_binary restic; exec python3 ops/drive.py ;;
  activate) exec bash ops/activate.sh "${2:-}" ;;
  tunnel)
    ensure_binary cloudflared
    source install.sh
    prompt_tunnel
    if [[ -n $token ]]; then
      file=$(mktemp "$PANEL_DATA/tunnel.XXXXXX")
      printf '%s' "$token" > "$file"
      mv "$file" "$PANEL_DATA/tunnel.token"
      echo 'Token saved. Check Networking in a moment.'
    fi ;;
  reset-admin|init-admin) exec node server.js "$1" ;;
  status) echo "Engine $ENGINE"; exec curl -fsS --max-time 5 http://127.0.0.1:8080/healthz ;;
  start)
    exec 9>"$PANEL_DATA/controller.lock"
    flock -n 9 || { echo 'Supervisor already active'; exit 0; }
    nohup bash ops/control.sh supervise </dev/null >>"$PANEL_DATA/supervisor.log" 2>&1 &
    pid=$!
    exec 9>&-
    for i in {1..45}; do
      kill -0 "$pid" 2>/dev/null || break
      if curl -fsS --max-time 1 http://127.0.0.1:8080/healthz >/dev/null 2>&1; then
        echo "Panel listening on http://127.0.0.1:8080 ($ENGINE)"
        exit 0
      fi
      sleep 1
    done
    echo "Health check failed. Inspect $PANEL_DATA/panel.log" >&2
    exit 1 ;;
  supervise)
    [[ -e /proc/$$/fd/9 ]] || exit 1
    echo "$$" > "$PANEL_DATA/supervisor.pid"
    trap 'exit 0' TERM INT
    trap 'jobs -pr | xargs -r kill 2>/dev/null || true; wait; rm -f "$PANEL_DATA/supervisor.pid"' EXIT
    watch_service() {
      local name=$1 child= delay=2 began
      shift
      trap 'if [[ -n $child ]]; then kill "$child" 2>/dev/null || true; wait "$child" || true; fi; exit 0' TERM INT
      while :; do
        began=$SECONDS
        "$@" 9>&- >>"$PANEL_DATA/$name.log" 2>&1 &
        child=$!
        echo "$child" > "$PANEL_DATA/$name.pid"
        wait "$child" || true
        child=
        rm -f "$PANEL_DATA/$name.pid"
        if (( SECONDS - began > 120 )); then delay=2; fi
        sleep "$delay" 9>&-
        if (( delay < 60 )); then delay=$((delay*2)); fi
      done
    }
    watch_service panel node server.js &
    wait ;;
  *) echo 'Usage: onion-vm start|status|reset-admin|tunnel|drive|activate|repair' >&2; exit 2 ;;
esac
