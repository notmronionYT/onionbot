"""Install a single release asset after checking GitHub's SHA-256 digest."""
import hashlib
import json
import os
import pathlib
import re
import shutil
import sys
import tarfile
import tempfile
import urllib.request

tool, arch, dest = sys.argv[1:]
repo, pattern = {
    'cloudflared': ('cloudflare/cloudflared', f'cloudflared-linux-{arch}'),
    'wgcf': ('ViRb3/wgcf', rf'wgcf_[0-9.]+_linux_{arch}'),
    'wireproxy': ('windtf/wireproxy', rf'wireproxy_linux_{arch}\.tar\.gz')
}[tool]
with urllib.request.urlopen(f'https://api.github.com/repos/{repo}/releases/latest', timeout=45) as response:
    assets = json.load(response)['assets']
asset, = [a for a in assets if re.fullmatch(pattern, a['name'])]
target = pathlib.Path(dest) / tool
with tempfile.TemporaryDirectory(dir=dest) as tmp:
    src = pathlib.Path(tmp) / 'asset'
    sha = hashlib.sha256()
    with urllib.request.urlopen(asset['browser_download_url'], timeout=90) as response, src.open('wb') as out:
        while chunk := response.read(1024 * 128):
            sha.update(chunk)
            out.write(chunk)
    if asset.get('digest') != 'sha256:' + sha.hexdigest():
        sys.exit(f'{tool} missing or incorrect GitHub SHA-256 digest')
    if tool == 'wireproxy':
        with tarfile.open(src, 'r:gz') as archive:
            item, = [m for m in archive if m.isfile() and pathlib.Path(m.name).name == tool]
            src = pathlib.Path(tmp) / tool
            with archive.extractfile(item) as inp, src.open('wb') as out:
                shutil.copyfileobj(inp, out)
    os.chmod(src, 0o755)
    os.replace(src, target)
