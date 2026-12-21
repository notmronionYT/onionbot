"""Prepare a verified restore as a fresh, inactive data directory."""
import argparse
import os
import pathlib
import shutil
import sqlite3
import tempfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('snapshot', type=pathlib.Path)
parser.add_argument('destination', type=pathlib.Path)
args = parser.parse_args()
os.umask(0o077)
if args.destination.exists() or args.destination.is_symlink():
    raise SystemExit('Use a new destination. Existing data has not been changed.')
stage = pathlib.Path(tempfile.mkdtemp(dir=args.destination.parent))
try:
    for directory in ('bots', 'backups', 'releases'):
        shutil.copytree(args.snapshot / directory, stage / directory, symlinks=True)
    shutil.copyfile(args.snapshot / 'recovery.sqlite', stage / 'panel.sqlite')
    db = sqlite3.connect(stage / 'panel.sqlite')
    if db.execute('PRAGMA integrity_check').fetchone() != ('ok',):
        raise ValueError('Database failed integrity check')
    for key, in db.execute('SELECT id FROM bots'):
        if not (stage / 'bots' / key).is_dir():
            raise ValueError('Snapshot lacks a workspace')
    for key, version in db.execute('SELECT id, version FROM sites'):
        if not (stage / 'releases' / key / version / 'index.html').is_file():
            raise ValueError('Snapshot lacks a published version')
    with db:
        db.execute('DELETE FROM sessions')
        db.execute("UPDATE bots SET config=json_set(config,'$.auto',0,'$.tasks',json('[]'))")
    db.close()
    stage.rename(args.destination)
    print('Prepared offline copy. Sessions, auto-start and scheduled jobs are disabled.')
finally:
    if stage.exists():
        shutil.rmtree(stage)
