#!/usr/bin/env bash
# Shared by the fresh installer and the service-account repair command.
install_panel_binary(){
  local tool=$1 arch=$2 dest=$3 src=$4
  case "$tool" in
    cloudflared)
      if command -v cloudflared >/dev/null && cloudflared tunnel run --help 2>&1 | grep -- '--token-file' >/dev/null; then
        if [[ ! $(command -v cloudflared) -ef $dest/cloudflared ]]; then
          cp "$(command -v cloudflared)" "$dest/cloudflared" || return 1
        fi
        chmod 755 "$dest/cloudflared" || return 1
        "$dest/cloudflared" --version
        return
      fi ;;
    restic)
      if command -v restic >/dev/null && restic version 2>/dev/null | awk 'NR==1 {split($2,v,"."); ok=(v[1]+0>0 || v[2]+0>=14)} END {exit !ok}'; then
        restic version
        return
      fi ;;
    *) return 2 ;;
  esac
  printf '  Downloading verified %s for Linux %s\n' "$tool" "$arch"
  python3 "$src/ops/release.py" "$tool" "$arch" "$dest" || return 1
  if [[ $tool == cloudflared ]]; then "$dest/$tool" --version; else "$dest/$tool" version; fi
}
