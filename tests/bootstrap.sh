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
