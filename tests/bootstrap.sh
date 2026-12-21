#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
for f in install.sh ops/*.sh tests/*.sh; do bash -n "$f"; done
source install.sh
check_release .
for f in server.js lib/*.js public/app.js; do node --check "$f"; done
sample=eyJaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa==
[[ $(parse_token "$sample") == "$sample" ]]
[[ $(parse_token "cloudflared tunnel run --token '$sample'") == "$sample" ]]
[[ $(parse_token "docker run cloudflare/cloudflared tunnel run --token=$sample") == "$sample" ]]
if parse_token "$sample;id"; then exit 1; fi
if parse_token '--token $(hostname)'; then exit 1; fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
if (check_release "$work") 2>/dev/null; then exit 1; fi
node -e 'for(const name of Object.keys(require("./package.json").dependencies)) require("fs").accessSync("node_modules/"+name)'
python3 -c 'import ast; ast.parse(open("ops/release.py").read())'
echo 'Bootstrap checks passed'
[[ $(parse_token "sudo cloudflared service install $sample") == "$sample" ]]
[[ $(parse_token " TUNNEL_TOKEN=$sample ") == "$sample" ]]
prompt_tunnel >/dev/null <<<"retry
cloudflared tunnel run --token $sample"
[[ $token == "$sample" ]]
prompt_tunnel >/dev/null <<<""
[[ -z $token ]]
# Simulate a host with GitHub API requests blocked and an old Ubuntu restic.
(
  mkdir -p "$work"/{bin,shim,src/ops}
  cp ops/release.py "$work/src/ops/"
  python3 - "$work" <<'PY'
import hashlib, json, pathlib, sys
base = pathlib.Path(sys.argv[1])
pins = json.loads(pathlib.Path('ops/releases.json').read_text())
for tool in ('cloudflared', 'restic', 'wgcf', 'wireproxy'):
    for cpu in ('amd64', 'arm64'):
        a = pins[tool][cpu]
        assert a['url'].startswith('https://github.com/') and '/releases/download/' in a['url']
        assert len(bytes.fromhex(a['sha256'])) == 32
payload = b'#!/bin/sh\necho verified\n'
(base/'payload').write_bytes(payload)
pins['cloudflared']['amd64']['sha256'] = hashlib.sha256(payload).hexdigest()
(base/'src/ops/releases.json').write_text(json.dumps(pins))
PY
  cat >"$work/shim/curl" <<'SH'
#!/bin/sh
while [ "$1" != -o ]; do shift; done
case "$3" in
  https://github.com/cloudflare/cloudflared/releases/download/*) cp "$FIXTURE/payload" "$2" ;;
  *) exit 22 ;;
esac
SH
  printf '#!/bin/sh\necho restic 0.9.6\n' >"$work/shim/restic"
  chmod +x "$work/shim/"*
  export PATH="$work/shim:/usr/bin:/bin" FIXTURE="$work"
  source ops/binaries.sh
  python3 "$work/src/ops/release.py" cloudflared amd64 "$work/bin"
  [[ $("$work/bin/cloudflared" --version) == verified ]]
  echo corrupt >"$work/payload"
  if python3 "$work/src/ops/release.py" cloudflared amd64 "$work/bin" 2>/dev/null; then exit 1; fi
  [[ $("$work/bin/cloudflared" --version) == verified ]]
  if install_panel_binary restic amd64 "$work/bin" "$work/src" >/dev/null 2>&1; then exit 1; fi
)
echo 'Direct download, checksum rejection and old restic detection passed'
