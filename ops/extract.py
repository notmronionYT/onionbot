"""Stream regular files and directories into a fresh private staging directory."""
import ctypes as c
import ctypes.util
import os
import pathlib
import shutil
import sys

lib = c.CDLL(ctypes.util.find_library("archive") or "libarchive.so")
P, I, S = c.c_void_p, c.c_int, c.c_char_p


def fn(name, result, *args):
    f = getattr(lib, "archive_" + name)
    f.argtypes = args
    f.restype = result
    return f


def require(ok):
    if not ok:
        raise ValueError("Unsafe, unsupported or oversized archive")


src, out, budget = sys.argv[1:]
budget = int(budget)
a = fn("read_new", P)()
fn("read_support_filter_all", I, P)(a)
fn("read_support_format_all", I, P)(a)
require(fn("read_open_filename", I, P, S, c.c_size_t)(a, os.fsencode(src), 65536) == 0)
header = fn("read_next_header", I, P, c.POINTER(P))
read = fn("read_data", c.c_ssize_t, P, P, c.c_size_t)
entry = P()
buf = c.create_string_buffer(65536)
for _ in range(100001):
    status = header(a, c.byref(entry))
    if status == 1:
        break
    require(status == 0)
    name = os.fsdecode(fn("entry_pathname", S, P)(entry))
    p = pathlib.PurePosixPath(name)
    require(not p.is_absolute() and ".." not in p.parts and "\\" not in name and len(p.parts) < 96)
    require(not fn("entry_hardlink", S, P)(entry) and not fn("entry_symlink", S, P)(entry))
    kind = fn("entry_filetype", I, P)(entry)
    dest = pathlib.Path(out) / p
    if kind == 0o040000:
        dest.mkdir(parents=True, exist_ok=True)
        continue
    require(kind == 0o100000)
    dest.parent.mkdir(parents=True, exist_ok=True)
    with dest.open("xb") as f:
        while True:
            n = read(a, buf, len(buf))
            if n == 0:
                break
            budget -= n
            require(n > 0 and budget >= 0)
            f.write(buf.raw[:n])
    if fn("entry_perm", I, P)(entry) & 0o100:
        dest.chmod(0o700)
else:
    require(False)
require(fn("read_free", I, P)(a) == 0)
