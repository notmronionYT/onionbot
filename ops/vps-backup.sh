#!/usr/bin/env bash
# Run on the managed VPS with its own restic credentials.
set -euo pipefail
umask 077
: "${RESTIC_REPOSITORY:?Choose an independent repository}"
: "${RESTIC_PASSWORD_FILE:?Supply an external password file}"
: "${ONION_HOST:?Set a stable unique server name}"
[[ $ONION_HOST =~ ^[A-Za-z0-9_-]+$ && $# -gt 0 ]] || exit 2
for folder in "$@"; do
  [[ -d $folder && $folder == /* && $folder != / ]] || exit 2
done
restic backup --host "$ONION_HOST" --tag onion-vps --exclude "$RESTIC_PASSWORD_FILE" -- "$@"
restic snapshots --host "$ONION_HOST" --tag onion-vps --latest 1
