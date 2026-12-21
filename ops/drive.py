"""Connect an rclone remote to a dedicated encrypted Onion VM repository."""
import getpass
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

os.umask(0o077)
home = Path(os.environ['PANEL_HOME'])
cfg = home / 'onion-vm.json'
rc = home / 'rclone.conf'
settings = json.loads(cfg.read_text()) if cfg.exists() else {}
print('Onion VM / Google Drive and rclone storage')
print('Create a remote named drive using Google Drive in the rclone menu. Quit the menu with q once saved.')
os.environ['RCLONE_CONFIG'] = str(rc)
if not rc.exists() or input('Edit rclone connections? [y/N] ').lower() == 'y':
    subprocess.run(['rclone', 'config'], check=True)
remotes = subprocess.check_output(['rclone', 'listremotes'], text=True).splitlines()
print('Available remotes:', ', '.join(remotes))
remote = (input('Remote name [drive]: ').strip() or 'drive').rstrip(':')
if remote + ':' not in remotes or not re.fullmatch(r'[a-zA-Z0-9_-]+', remote):
    raise SystemExit('Select a configured remote')
folder = input('Dedicated backup folder [OnionVM]: ').strip() or 'OnionVM'
if not re.fullmatch(r'[a-zA-Z0-9_-]+', folder):
    raise SystemExit('Use a single folder name with letters, digits, underscores or hyphens')
repository = 'rclone:' + remote + ':' + folder
new = input('Type NEW for an empty repository or Enter to reconnect: ') == 'NEW'
password = getpass.getpass('Vault passphrase (keep a copy outside this VPS): ')
if len(password) < (16 if new else 1) or (new and password != getpass.getpass('Repeat passphrase: ')):
    raise SystemExit('New passwords need 16+ characters and must match')
minutes = int(input('Minutes between snapshots [60, 0 for manual]: ') or '60')
keep = int(input('Keep last N snapshots [7, 0 keeps all]: ') or '7')
if not (minutes == 0 or 5 <= minutes <= 525600) or not (keep == 0 or 2 <= keep <= 10000):
    raise SystemExit('Minimum interval is 5 minutes. Keep at least two snapshots or use 0.')
folders = input('Optional readable VPS folders, comma separated (e.g. /srv/sites,/srv/exports): ')
extra = [Path(x.strip()).resolve() for x in folders.split(',') if x.strip()]
if any(not f.is_dir() or not os.access(f,os.R_OK|os.X_OK) or f == home or f in home.parents or home in f.parents for f in extra):
    raise SystemExit('Choose readable folders outside the panel home.')
if settings.get('vault') and input('Replace active vault configuration? Type SWITCH: ') != 'SWITCH':
    raise SystemExit('Existing configuration retained')
with tempfile.NamedTemporaryFile(mode='w', dir=home, prefix='vault-', suffix='.key', delete=False) as key:
    key.write(password + '\n')
env = dict(os.environ, RESTIC_REPOSITORY=repository, RESTIC_PASSWORD_FILE=key.name)
try:
    subprocess.run(['restic', 'init'] if new else ['restic', 'snapshots', '--tag', 'onion-vm', '--latest', '1'], env=env, check=True)
except BaseException:
    Path(key.name).unlink()
    raise
settings['vault'] = dict(extraPaths=list(map(str,extra)), repository=repository, passwordFile=key.name, minutes=minutes, keepLast=keep, environment={'RCLONE_CONFIG': str(rc)})
with tempfile.NamedTemporaryFile(mode='w', dir=home, delete=False) as f:
    json.dump(settings, f, indent=2)
os.replace(f.name, cfg)
print('Vault connected. Open Master backup and verify a recovery point before retiring the old server.')
