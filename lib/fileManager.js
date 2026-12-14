const { fs, path, check, root, dir, crypto, number, fail } = require("./db"),
  e = require("./engine");
const { pipeline } = require("stream/promises"),
  exec = require("util").promisify(require("child_process").execFile);
const mb = 1048576;
function resolve(base, name = "", allowRoot = false) {
  check(
    typeof name === "string" &&
      !name.startsWith("/") &&
      !/[\\\x00-\x1f]/.test(name),
    "Invalid path",
  );
  let file = base;
  for (const part of name.split("/").filter(Boolean)) {
    check(part !== ".." && part !== ".", "Invalid path");
    file = path.join(file, part);
    const s = fs.lstatSync(file, { throwIfNoEntry: false });
    check(
      !s || s.isDirectory() || s.isFile(),
      "Links and special files are blocked",
    );
  }
  check(allowRoot || file !== base, "Choose a file");
  return file;
}
const size = async (f) =>
  parseInt((await exec("du", ["-sk", f])).stdout) * 1024;
async function locked(b, fn) {
  e.idle(b.id);
  e.locks.add(b.id);
  try {
    return await fn();
  } finally {
    e.locks.delete(b.id);
  }
}
const unique = (f) => {
  check(!fs.existsSync(f), "Destination exists");
  fs.mkdirSync(path.dirname(f), { recursive: true });
  return f;
};
function validateTree(f) {
  const s = fs.lstatSync(f);
  check(s.isDirectory() || s.isFile(), "Remove links or special files first");
  if (s.isDirectory())
    for (const k of fs.readdirSync(f)) validateTree(path.join(f, k));
}
const backupDir = (b) => path.join(root, "backups", b.id);
async function backup(b) {
  const base = dir(b.id),
    out = backupDir(b);
  fs.mkdirSync(out, { recursive: true });
  const f = path.join(out, Date.now() + ".tar.gz");
  try {
    await exec(
      "tar",
      [
        "--exclude=./.venv",
        "--exclude=./node_modules",
        "--exclude=./.git",
        "-czf",
        f + ".part",
        "-C",
        base,
        ".",
      ],
      { timeout: 600000 },
    );
    fs.renameSync(f + ".part", f);
  } finally {
    fs.rmSync(f + ".part", { force: true });
  }
  return path.basename(f);
}
async function extract(b, src, target, restore) {
  const base = dir(b.id),
    stage = fs.mkdtempSync(path.join(root, "stage-"));
  try {
    const budget = b.disk * mb - (restore ? 0 : await size(base));
    await exec("python3", ["ops/extract.py", src, stage, String(budget)], {
      timeout: 600000,
    }).catch(() =>
      fail("Extraction failed. Check links, format, paths and quota."),
    );
    if (restore) {
      const old = stage + ".old";
      fs.renameSync(base, old);
      try {
        fs.renameSync(stage, base);
      } catch (err) {
        fs.renameSync(old, base);
        throw err;
      }
      fs.rmSync(old, { recursive: true });
    } else {
      fs.mkdirSync(target, { recursive: true });
      const names = fs.readdirSync(stage);
      for (const n of names)
        check(
          !fs.lstatSync(path.join(target, n), { throwIfNoEntry: false }),
          "Extraction would overwrite files",
        );
      for (const n of names)
        fs.renameSync(path.join(stage, n), path.join(target, n));
    }
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}
async function upload(req, b) {
  const base = dir(b.id),
    q = req.query,
    dest = resolve(base, q.path),
    total = number(q.total, 0, Number.MAX_SAFE_INTEGER);
  const staging = path.join(root, "uploads", b.id);
  fs.mkdirSync(staging, { recursive: true });
  const part = path.join(
    staging,
    crypto
      .createHash("sha256")
      .update(JSON.stringify([q.path, total, q.modified]))
      .digest("hex"),
  );
  const offset = fs.statSync(part, { throwIfNoEntry: false })?.size || 0;
  if (req.method === "DELETE") {
    fs.rmSync(part, { force: true });
    return {};
  }
  unique(dest);
  if (req.method === "GET") return { offset };
  const len = number(req.headers["content-length"], 0, 20 * mb);
  check(
    offset === Number(q.offset) && offset + len <= total && (len || !total),
    "Chunk offset mismatch",
    409,
  );
  check(
    (await size(base)) + (await size(staging)) + len <= b.disk * mb + 4096,
    "Disk quota exceeded",
  );
  try {
    await pipeline(
      req,
      fs.createWriteStream(part, { flags: "a", highWaterMark: 65536 }),
    );
    check(fs.statSync(part).size === offset + len, "Incomplete chunk");
    if (offset + len === total) fs.renameSync(part, dest);
  } catch (err) {
    if (fs.existsSync(part)) fs.truncateSync(part, offset);
    throw err;
  }
  return { offset: offset + len };
}
async function files(b, q, res) {
  const base = dir(b.id),
    f = resolve(base, q.path, true),
    op = q.op;
  const src = () => resolve(base, q.path),
    dest = () => unique(resolve(base, q.to));
  const room = async (n) =>
    check((await size(base)) + n <= b.disk * mb, "Disk quota exceeded");
  switch (op) {
    case "list":
      return fs.readdirSync(f).map((name) => {
        const s = fs.lstatSync(path.join(f, name));
        return {
          name,
          folder: s.isDirectory(),
          link: !s.isFile() && !s.isDirectory(),
          bytes: s.size,
          mode: (s.mode & 511).toString(8),
        };
      });
    case "read":
      check(fs.statSync(src()).size <= mb, "Editor limit is 1 MiB");
      return { text: fs.readFileSync(f, "utf8") };
    case "write":
      check(typeof q.text === "string");
      await room(
        Buffer.byteLength(q.text) -
          (fs.statSync(src(), { throwIfNoEntry: false })?.size || 0),
      );
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, q.text);
      break;
    case "mkdir":
      fs.mkdirSync(src(), { recursive: true });
      break;
    case "move":
      fs.renameSync(src(), dest());
      break;
    case "copy":
      validateTree(src());
      await room(await size(f));
      await fs.promises.cp(f, dest(), { recursive: true });
      break;
    case "delete":
      for (const p of q.paths.map((n) => resolve(base, n)))
        await fs.promises.rm(p, { recursive: true, force: true });
      break;
    case "compress": {
      const inputs = q.paths.map(
        (n) => "./" + path.relative(base, resolve(base, n)),
      );
      check(inputs.length);
      const out = dest();
      check(/\.(zip|tar\.gz)$/.test(out));
      const tmp = path.join(root, crypto.randomUUID() + path.extname(out));
      try {
        await exec(
          out.endsWith(".zip") ? "zip" : "tar",
          out.endsWith(".zip")
            ? ["-qry", tmp, ...inputs]
            : ["-czf", tmp, "--", ...inputs],
          { cwd: base, timeout: 600000 },
        );
        await room(fs.statSync(tmp).size);
        fs.renameSync(tmp, out);
      } finally {
        fs.rmSync(tmp, { force: true });
      }
      break;
    }
    case "extract":
      await extract(b, src(), resolve(base, q.to, true), false);
      break;
    case "backup":
      return { name: await backup(b) };
    case "backups":
      return fs.existsSync(backupDir(b))
        ? fs.readdirSync(backupDir(b)).filter((n) => n.endsWith(".tar.gz"))
        : [];
    case "restore":
      await extract(b, resolve(backupDir(b), q.path), base, true);
      break;
    case "removeBackup":
      fs.unlinkSync(resolve(backupDir(b), q.path));
      break;
    case "download":
    case "snapshot": {
      const file = op === "download" ? src() : resolve(backupDir(b), q.path);
      check(fs.statSync(file).isFile());
      res.attachment(path.basename(file));
      await pipeline(fs.createReadStream(file), res);
      return;
    }
    default:
      fail("Unknown operation");
  }
  return {};
}
module.exports = { locked, files, upload, backup, resolve, backupDir };
