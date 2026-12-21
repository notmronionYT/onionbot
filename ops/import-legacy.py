"""Copy stopped Onion Bot Hosting workspaces into a stopped Onion VM instance."""
import argparse
import json
import os
import pathlib
import re
import shlex
import shutil
import sqlite3
import uuid

os.umask(0o077)
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("legacy_data", type=pathlib.Path)
parser.add_argument("new_data", type=pathlib.Path)
parser.add_argument("--owner", required=True)
parser.add_argument("--legacy-owner", type=int, required=True)
args = parser.parse_args()
old = sqlite3.connect((args.legacy_data / "panel.db").resolve().as_uri() + "?mode=ro", uri=True)
old.row_factory = sqlite3.Row
new = sqlite3.connect((args.new_data / "panel.sqlite").resolve().as_uri() + "?mode=rw", uri=True)
owner = new.execute("SELECT id FROM users WHERE name=? AND disabled=0", (args.owner,)).fetchone()
if not owner:
    raise SystemExit("Create the target user first")
for row in old.execute("SELECT * FROM bots WHERE owner_id=?", (args.legacy_owner,)):
    key = row["id"]
    if not re.fullmatch(r"[A-Za-z0-9_-]+", key):
        raise ValueError("Invalid workspace ID")
    src = args.legacy_data / "bots" / key
    if src.is_symlink() or not src.is_dir():
        raise ValueError("Missing or unsafe source")
    uid = uuid.uuid5(uuid.NAMESPACE_URL, "onion-bot-hosting/" + key).hex[:24]
    dest = args.new_data / "bots" / uid
    if new.execute("SELECT id FROM bots WHERE id=?", (uid,)).fetchone():
        continue
    runtime = {"python": "python", "nodejs": "node", "custom": "bash"}[row["runtime"]]
    entry = shlex.quote(row["entry_file"])
    command = row["start_cmd"] or {"python": "python -u ", "node": "node ", "bash": "bash "}[runtime] + entry
    c = dict(name=row["name"], runtime=runtime, command=command, template="Imported",
             version="default", ram=row["ram_limit_mb"], disk=4096, cpu=100, install=False,
             auto=False, restart=bool(row["auto_restart"]), warp=False, tasks=[])
    dest.mkdir()
    try:
        def reject_links(folder, names):
            skip = {"node_modules", ".venv", "venv", "__pycache__"}
            for name in set(names) - skip:
                if (pathlib.Path(folder) / name).is_symlink():
                    raise ValueError("Remove symbolic links before importing")
            return skip
        shutil.copytree(src, dest, dirs_exist_ok=True, ignore=reject_links)
        env = json.loads(row["env_json"])
        with (dest / ".env").open("a", encoding="utf8") as f:
            for k, v in env.items():
                if not re.fullmatch("[A-Za-z_][A-Za-z_0-9]*", k):
                    raise ValueError("Unsupported environment key")
                quote = next((q for q in ["'", '"', chr(96)] if q not in str(v)), None)
                if not quote:
                    raise ValueError("Review quoting in legacy environment")
                f.write(f"\n{k}={quote}{v}{quote}\n")
        with new:
            new.execute("INSERT INTO bots VALUES(?,?,?)", (uid, owner[0], json.dumps(c)))
        print("Imported offline", uid)
    except Exception:
        shutil.rmtree(dest)
        raise
