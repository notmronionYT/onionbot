#!/usr/bin/env bash
set -eu
umask 077
cd "$PANEL_HOME"
[[ ${1:-} =~ ^restored-[a-zA-Z0-9_-]+$ && -d $1 && ! -L $1 ]] || { echo 'Pass the restored- folder name from Master backup'; exit 1; }
stage=$(mktemp -d "$PANEL_HOME/recovery-XXXXXXXX")
python3 app/ops/recover.py "$1" "$stage/new"
echo 'This switches the local instance to the recovered database, websites and bots.'
echo 'The current data directory stays available for rollback. Stop active bots first.'
read -rp 'Type RESTORE to continue: ' answer
[[ $answer == RESTORE ]] || exit 1
exec 8>activate.lock
flock -n 8 || exit 1
exec 9>data/controller.lock
if ! flock -n 9; then
  pid=$(cat data/supervisor.pid)
  [[ $pid =~ ^[0-9]+$ && "/proc/$pid/cwd" -ef "$PANEL_HOME/app" ]]
  grep -azq '^supervise$' "/proc/$pid/cmdline"
  kill -TERM "$pid"
  flock -w 45 9 || { echo 'Supervisor still running. No switch made.'; exit 1; }
fi
if [[ -s data/tunnel.token ]]; then cp data/tunnel.token "$stage/new/"; fi
mv data "$stage/previous"
if ! mv "$stage/new" data; then mv "$stage/previous" data; exit 1; fi
exec 9>&-
echo "Previous data saved under $stage/previous"
if ! bash app/ops/control.sh start 8>&-; then echo "Inspect data/panel.log before rollback"; exit 1; fi
echo 'Recovered. Use onion-vm reset-admin and review jobs before starting bots.'
