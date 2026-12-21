#!/usr/bin/env bash
set -eo pipefail
umask 077
cd "$PANEL_HOME"
export NVM_DIR="$PWD/nvm" PATH="$PWD/bin:$PATH"
if [[ ! -s $NVM_DIR/nvm.sh ]]; then
  git clone --quiet --depth 1 --branch v0.40.3 https://github.com/nvm-sh/nvm.git "$NVM_DIR"
fi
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
configure_warp(){
  for tool in wgcf wireproxy; do
    python3 app/ops/release.py "$tool" "$1" bin || return 1
  done
  (
    cd data || exit 1
    [[ -s wgcf-account.toml ]] || timeout 90 wgcf register --accept-tos || exit 1
    [[ -s wgcf-profile.conf ]] || timeout 90 wgcf generate || exit 1
    printf 'WGConfig = %s/wgcf-profile.conf\n[Socks5]\nBindAddress = 127.0.0.1:10809\n[http]\nBindAddress = 127.0.0.1:10808\n' "$PWD" > wireproxy.conf || exit 1
    chmod 600 wgcf* wireproxy.conf || exit 1
    wireproxy -c wireproxy.conf -n || exit 1
    touch warp.enabled
  )
}
if [[ $2 == yes ]]; then
  configure_warp "$1" || echo 'Optional WARP setup failed. Continuing with the panel. Retry from Networking.' >&2
fi
if command -v docker >/dev/null && timeout 8 docker info >/dev/null 2>&1; then
  docker build --target runtime -t onion-bot-runtime:local app
else
  echo 'Docker unavailable to panel account. Native mode selected.'
fi
