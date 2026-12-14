const { spawn, spawnSync, execFile } = require("child_process"),
  { EventEmitter } = require("events");
const {
  fs,
  path,
  root,
  dir,
  bot,
  check,
  one,
  all,
  run,
  audit,
} = require("./db");
const docker =
    process.env.ENGINE === "docker" ||
    (!process.env.ENGINE &&
      spawnSync("docker", ["info"], { timeout: 6000, stdio: "ignore" })
        .status === 0),
  jobs = new Map(),
  locks = new Set(),
  events = new EventEmitter(),
  timers = new Map();
events.setMaxListeners(0);
const logPath = (id) => path.join(root, "logs", id + ".log");
function log(id, data) {
  let f = logPath(id);
  if ((fs.statSync(f, { throwIfNoEntry: false })?.size || 0) > 4194304)
    fs.truncateSync(f);
  fs.appendFileSync(f, data);
  events.emit(id, String(data));
}
function cleanFile(b) {
  const file = path.join(dir(b.id), ".env"),
    s = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!s) return "";
  check(s.isFile() && s.size <= 65536, "Invalid .env");
  return fs.readFileSync(file, "utf8");
}
function spec(b, cmd, tty = false, extra = false) {
  const id = b.id,
    wd = dir(id),
    name = "onion-" + id;
  let env = {
    HOME: "/work",
    TERM: "xterm-256color",
    LANG: "C.UTF-8",
    PATH: "/work/.venv/bin:/runtime/bin:/tools:/usr/local/bin:/usr/bin:/bin",
    PYTHONUNBUFFERED: "1",
  };
  if (!extra) Object.assign(env, require("dotenv").parse(cleanFile(b)));
  if (b.warp) {
    check(
      !docker && fs.existsSync(path.join(root, "warp.enabled")),
      "WARP requires the local native proxy",
    );
    Object.assign(env, {
      HTTP_PROXY: "http://127.0.0.1:10808",
      HTTPS_PROXY: "http://127.0.0.1:10808",
      ALL_PROXY: "socks5h://127.0.0.1:10809",
    });
  }
  if (docker) {
    if (extra)
      return [
        "docker",
        ["exec", tty ? "-it" : "-i", name, "bash", "-lc", cmd],
        process.env,
      ];
    check(b.version === "default", "Select the image default version");
    const envFile = path.join(root, "logs", id + ".env");
    const lines = Object.entries(env)
      .filter(([k]) => /^[A-Za-z_][A-Za-z_0-9]*$/.test(k))
      .map(([k, v]) => {
        check(
          !/[\r\n]/.test(v),
          "Docker environment values must be single-line",
        );
        return k + "=" + v;
      });
    fs.writeFileSync(envFile, lines.join("\n"), { mode: 0o600 });
    return [
      "docker",
      [
        "run",
        "--rm",
        "-i",
        "--name",
        name,
        "--user",
        process.getuid() + ":" + process.getgid(),
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--pids-limit=256",
        "--memory",
        b.ram + "m",
        "--cpus",
        String(b.cpu / 100),
        "--read-only",
        "--tmpfs",
        "/tmp:size=128m",
        "-v",
        wd + ":/work:rw",
        "-w",
        "/work",
        "--env-file",
        envFile,
        "onion-bot-runtime:local",
        "bash",
        "-c",
        cmd,
      ],
      process.env,
    ];
  }
  check(
    process.env.ALLOW_NATIVE_EXEC !== "0" && process.getuid() !== 0,
    "Native execution requires a non-root service and enabled sandbox",
  );
  const args = [
    "--die-with-parent",
    "--unshare-all",
    "--share-net",
    "--cap-drop",
    "ALL",
    "--proc",
    "/proc",
    "--dev",
    "/dev",
    "--tmpfs",
    "/tmp",
  ];
  for (const f of [
    "/usr",
    "/bin",
    "/sbin",
    "/lib",
    "/lib64",
    "/etc/ssl",
    "/etc/hosts",
    "/etc/resolv.conf",
    "/etc/nsswitch.conf",
    "/etc/ca-certificates",
    "/etc/alternatives",
  ])
    if (fs.existsSync(f)) args.push("--ro-bind", f, f);
  let runtime = path.dirname(path.dirname(process.execPath));
  if (b.runtime === "node" && b.version !== "default") {
    const base = path.join(
      process.env.NVM_DIR || "/nonexistent",
      "versions/node",
    );
    const version = fs
      .readdirSync(base)
      .filter((v) => v.startsWith("v" + b.version + "."))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .pop();
    check(version, "Node version unavailable");
    runtime = path.join(base, version);
  }
  if (runtime != "/usr" && runtime != "/usr/local")
    args.push("--ro-bind", runtime, "/runtime");
  if (process.env.PANEL_HOME) {
    const packages = path.join(process.env.PANEL_HOME, "lib/node_modules");
    if (fs.existsSync(packages)) {
      args.push("--ro-bind", packages, "/packages", "--dir", "/tools");
      for (const [name, target] of [
        ["pnpm", "pnpm/bin/pnpm.cjs"],
        ["yarn", "yarn/bin/yarn.js"],
      ])
        args.push("--symlink", "/packages/" + target, "/tools/" + name);
    }
  }
  args.push("--bind", wd, "/work", "--chdir", "/work", "--clearenv");
  for (const [k, v] of Object.entries(env))
    if (/^[a-zA-Z_][a-zA-Z_0-9]*$/.test(k)) args.push("--setenv", k, v);
  return [
    "bwrap",
    [...args, "/bin/bash", "-c", cmd],
    { PATH: "/usr/bin:/bin" },
  ];
}
function idle(id) {
  check(
    !jobs.has(id) && !locks.has(id),
    "Stop the bot and wait for active operations first",
    409,
  );
}
function start(id) {
  idle(id);
  const b = bot(id);
  check(
    b && one("SELECT id FROM users WHERE id=? AND disabled=0", b.uid),
    "Account disabled",
  );
  clearTimeout(timers.get(id));
  let setup =
    b.runtime === "python"
      ? "test -x .venv/bin/python || " +
        (b.version === "default" ? "python3" : "python" + b.version) +
        " -m venv .venv; "
      : "";
  if (b.install)
    setup +=
      b.runtime === "python"
        ? "if test -f requirements.txt; then python -m pip install -r requirements.txt; fi; "
        : b.runtime === "node"
          ? "if test -f package.json; then npm install; fi; "
          : "";
  const [exe, args, env] = spec(b, "set -e; " + setup + b.command);
  if (docker) fs.writeFileSync(path.join(root, "logs", id + ".container"), "1");
  const p = spawn(exe, args, { env, detached: true }),
    j = { p, since: Date.now(), extra: new Set(), cpu: 0, ram: 0 };
  jobs.set(id, j);
  log(id, "\r\n[panel] Starting " + b.name + "\r\n");
  for (const stream of [p.stdout, p.stderr])
    stream.setEncoding("utf8").on("data", (s) => log(id, s));
  p.stdin.on("error", () => {});
  p.on("error", (e) => log(id, e.message));
  p.once("close", (code) => {
    for (const kill of j.extra) kill();
    if (docker) {
      fs.rmSync(path.join(root, "logs", id + ".env"), { force: true });
      const result = spawnSync(
        "docker",
        ["ps", "-aq", "--filter", "name=^/onion-" + id + "$"],
        { encoding: "utf8", timeout: 6000 },
      );
      if (result.status !== 0 || result.stdout.trim()) locks.add(id);
      else
        fs.rmSync(path.join(root, "logs", id + ".container"), { force: true });
    }
    jobs.delete(id);
    log(id, "\r\n[panel] Exit " + code + "\r\n");
    if (j.restart || (!j.stop && code !== 0 && b.restart))
      timers.set(
        id,
        setTimeout(
          () => {
            try {
              start(id);
            } catch (e) {
              log(id, e.message);
            }
          },
          j.restart ? 300 : 8000,
        ),
      );
  });
}
function stop(id, kill = false, restart = false) {
  clearTimeout(timers.get(id));
  const j = jobs.get(id);
  if (!j) {
    if (restart) start(id);
    return;
  }
  j.stop = true;
  j.restart = restart;
  if (docker)
    execFile("docker", [kill ? "kill" : "stop", "onion-" + id], () => {});
  else {
    try {
      process.kill(-j.p.pid, kill ? "SIGKILL" : "SIGTERM");
    } catch {}
  }
  if (!kill)
    setTimeout(() => {
      if (jobs.get(id) === j) stop(id, true, j.restart);
    }, 12000).unref();
}
function stats(id) {
  let j = jobs.get(id);
  return {
    status: j ? (j.stop ? "Stopping" : "Running") : "Offline",
    since: j?.since || 0,
    pid: j?.p.pid || 0,
    cpu: j?.cpu || 0,
    ram: j?.ram || 0,
    disk: usage.get(id) || 0,
  };
}
const usage = new Map();
let polling = false;
const exec = require("util").promisify(execFile);
async function monitor() {
  if (polling) return;
  polling = true;
  try {
    let rows = (await exec("ps", ["-eo", "pid=,ppid=,rss=,pcpu="])).stdout
      .trim()
      .split("\n")
      .map((l) => l.trim().split(/\s+/).map(Number));
    for (let { id } of all("SELECT id FROM bots")) {
      const b = bot(id),
        j = jobs.get(id);
      try {
        const mb =
          parseInt(
            (await exec("du", ["-sk", dir(id)], { timeout: 4000 })).stdout,
          ) / 1024;
        usage.set(id, mb);
        if (!j) continue;
        if (docker) {
          const raw = (
            await exec(
              "docker",
              [
                "stats",
                "--no-stream",
                "--format",
                "{{.CPUPerc}} {{.MemUsage}}",
                "onion-" + id,
              ],
              { timeout: 5000 },
            )
          ).stdout.split(" ");
          j.cpu = parseFloat(raw[0]);
          j.ram =
            parseFloat(raw[1]) *
            (raw[1].includes("GiB")
              ? 1024
              : raw[1].includes("KiB")
                ? 1 / 1024
                : 1);
        } else {
          const ids = new Set([j.p.pid]);
          let n;
          do {
            n = ids.size;
            for (const [pid, parent] of rows) if (ids.has(parent)) ids.add(pid);
          } while (n !== ids.size);
          let group = rows.filter((r) => ids.has(r[0]));
          j.cpu = group.reduce((a, r) => a + r[3], 0);
          j.ram = group.reduce((a, r) => a + r[2], 0) / 1024;
        }
        if (jobs.get(id) !== j) continue;
        if (j.ram > b.ram || mb > b.disk) {
          log(id, "Quota exceeded\n");
          stop(id, true);
        }
      } catch {}
    }
  } finally {
    polling = false;
  }
}
setInterval(() => monitor().catch(() => {}), 4000).unref();
function recover(id) {
  const marker = path.join(root, "logs", id + ".container");
  if (!fs.existsSync(marker)) return;
  if (!docker) {
    locks.add(id);
    return;
  }
  const found = spawnSync(
    "docker",
    ["ps", "-aq", "--filter", "name=^/onion-" + id + "$"],
    { encoding: "utf8", timeout: 6000 },
  );
  if (
    found.status !== 0 ||
    (found.stdout.trim() &&
      spawnSync("docker", ["rm", "-f", "onion-" + id], { timeout: 20000 })
        .status !== 0)
  ) {
    locks.add(id);
    return;
  }
  fs.rmSync(marker, { force: true });
  fs.rmSync(path.join(root, "logs", id + ".env"), { force: true });
}
module.exports = {
  recover,
  start,
  stop,
  jobs,
  locks,
  idle,
  stats,
  events,
  logPath,
  log,
  spec,
  cleanFile,
  docker,
};
