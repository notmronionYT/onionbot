#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")/.."
source install.sh
guard=$(container_guard)
# Run the guard against captured status formats without modifying the host.
python3 - "$guard" <<'PY'
import io, sys
from unittest.mock import patch
guard = sys.argv[1].split('\ntry:\n')[0]
scope = {}
exec(guard, scope)
def check(uid='1000 1000 1000 1000', gid='1000 1000 1000 1000', groups='1000', caps='0'):
    status = f'Uid: {uid}\nGid: {gid}\nGroups: {groups}\nCapEff: {caps}\nCapPrm: 0\nCapInh: 0\nCapAmb: 0\n'
    with patch("builtins.open",return_value=io.StringIO(status)):
        return scope["identity"]()
assert check() == "1000:1000:1000"
for bad in [dict(uid='0 0 0 0'),dict(gid='0 0 0 0'),dict(groups='0 1000'),dict(uid='1000 1000 0 1000'),dict(caps='80')]:
    try:
        check(**bad)
    except ValueError:
        continue
    raise AssertionError(bad)
PY
if /usr/bin/python3 -I -S -c "$guard" probe >/dev/null 2>&1; then
  base=$(mktemp -d)
  trap 'rm -rf -- "$base"' EXIT
  kernel_runner
  { printf '#!/bin/bash\nexec '; printf '%q ' "${run[@]}"; printf '/bin/sh -c '\''test "$ALLOW_NATIVE_EXEC" = 0 && test -w "$HOME"'\''\n'; } >"$base/cli"
  bash "$base/cli"
  if /usr/bin/python3 -I -S -c "$guard" wrong /bin/true 2>/dev/null; then exit 1; fi
fi
echo 'Container identity guard tests passed'
