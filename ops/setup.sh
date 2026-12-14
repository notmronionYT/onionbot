#!/usr/bin/env bash
set -eo pipefail
umask 077
cd "$PANEL_HOME"
export NVM_DIR="$PWD/nvm" PATH="$PWD/bin:$PATH"
git clone --quiet --depth 1 --branch v0.40.3 https://github.com/nvm-sh/nvm.git "$NVM_DIR"
if [[ ! -e /etc/alpine-release ]]; then
  source "$NVM_DIR/nvm.sh" --no-use
  nvm install 22
  nvm alias default 22
fi
node -e 'const [a,b]=process.versions.node.split(".").map(Number); if(a<22||a===22&&b<16)process.exit(1)'
ln -sfn "$(dirname "$(dirname "$(command -v node)")")" node
npm install -g --prefix "$PWD" yarn@1.22.22 pnpm@10
python3 -m venv data/venv-test
data/venv-test/bin/python -m pip --version
rm -rf data/venv-test
(cd app && npm ci --omit=dev --no-audit --no-fund)
python3 app/ops/release.py cloudflared "$1" bin
if [[ $2 == yes ]]; then
  for tool in wgcf wireproxy; do python3 app/ops/release.py "$tool" "$1" bin; done
  (
    cd data
    wgcf register --accept-tos
    wgcf generate
    printf 'WGConfig = %s/wgcf-profile.conf\n[Socks5]\nBindAddress = 127.0.0.1:10809\n[http]\nBindAddress = 127.0.0.1:10808\n' "$PWD" > wireproxy.conf
    chmod 600 wgcf* wireproxy.conf
    wireproxy -c wireproxy.conf -n
    touch warp.enabled
  )
fi
if command -v docker >/dev/null && timeout 8 docker info >/dev/null 2>&1; then
  docker build --target runtime -t onion-bot-runtime:local app
else
  echo 'Docker unavailable to panel account. Native mode selected.'
fi
