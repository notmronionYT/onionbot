"""Install a pinned Linux binary without any release discovery API calls."""
import bz2
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile


def install(tool, arch, dest):
    pins = json.loads(Path(__file__).with_name("releases.json").read_text())
    asset = pins[tool][arch]
    with tempfile.TemporaryDirectory(dir=dest) as tmp:
        src = Path(tmp) / "asset"
        binary = Path(tmp) / tool
        subprocess.run([
            "curl", "-fsSL", "--proto", "=https", "--proto-redir", "=https",
            "--retry", "3", "--retry-delay", "2", "--connect-timeout", "15",
            "--max-time", "240", "-o", str(src), asset["url"]
        ], check=True)
        digest = hashlib.sha256()
        with src.open("rb") as inp:
            for block in iter(lambda: inp.read(131072), b""):
                digest.update(block)
        if digest.hexdigest() != asset["sha256"]:
            raise ValueError("SHA-256 mismatch, downloaded file discarded")
        if tool == "wireproxy":
            with tarfile.open(src, "r:gz") as archive:
                item, = [m for m in archive if m.isfile() and Path(m.name).name == tool]
                with archive.extractfile(item) as inp, binary.open("wb") as out:
                    shutil.copyfileobj(inp, out)
        elif tool == "restic":
            with bz2.open(src, "rb") as inp, binary.open("wb") as out:
                shutil.copyfileobj(inp, out)
        else:
            src.rename(binary)
        binary.chmod(0o755)
        os.replace(binary, Path(dest) / tool)


if __name__ == "__main__":
    try:
        install(*sys.argv[1:])
    except (KeyError, OSError, ValueError, tarfile.TarError, subprocess.CalledProcessError) as exc:
        sys.exit("Could not install {}: {}".format(sys.argv[1], exc))
