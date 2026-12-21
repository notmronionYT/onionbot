const { root, fs, path, check } = require("./db"),
  { spawn, execFile } = require("child_process");
const exec = require("util").promisify(execFile);
const token = path.join(root, "tunnel.token"),
  flag = path.join(root, "warp.enabled"),
  config = path.join(root, "wireproxy.conf");
const services = { tunnel: {}, warp: {} };
function stop(name) {
  const s = services[name];
  clearTimeout(s.timer);
  s.child?.kill();
  s.child = null;
  s.ready = false;
}
function start(name) {
  stop(name);
  const s = services[name],
    t = name === "tunnel";
  if (!fs.existsSync(t ? token : flag)) return;
  const p = spawn(
    t ? "cloudflared" : "wireproxy",
    t
      ? [
          "tunnel",
          "--no-autoupdate",
          "--metrics",
          "127.0.0.1:20841",
          "run",
          "--token-file",
          token,
        ]
      : ["-c", config],
    { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
  );
  s.child = p;
  const output = (x) =>
    (s.log = (
      (s.log || "") + String(x).replace(/eyJ[\w+/=-]{20,}/g, "[redacted]")
    ).slice(-8000));
  p.stdout.on("data", output);
  p.stderr.on("data", output);
  p.on("error", (x) => output(x.message));
  p.on("close", () => {
    if (s.child === p) {
      s.child = null;
      s.timer = setTimeout(() => start(name), 10000);
    }
  });
}
async function status() {
  const s = services.tunnel,
    w = services.warp;
  const ready =
    s.child &&
    (await fetch("http://127.0.0.1:20841/ready", {
      signal: AbortSignal.timeout(1200),
    })
      .then((r) => r.ok)
      .catch(() => false));
  return {
    tunnel: ready ? "Connected" : s.child ? "Connecting" : "Offline",
    warp: w.child ? "Running" : "Offline",
    log: [s.log, w.log].filter(Boolean).join("\n"),
  };
}
let busy = false;
async function manage(q) {
  check(!busy, "Provisioning in progress");
  busy = true;
  try {
    if (q.action === "save") {
      const raw = String(q.token).trim(),
        t =
          raw.match(
            /(?:^|\s)(?:--token(?:=|\s+)|service\s+install\s+|TUNNEL_TOKEN=)["']?([\w+/=-]+)/,
          )?.[1] || raw;
      check(/^eyJ[\w+/-]{32,}={0,2}$/.test(t), "Invalid token");
      fs.writeFileSync(token + ".new", t, { mode: 0o600 });
      fs.renameSync(token + ".new", token);
      start("tunnel");
    } else if (q.action === "restart") start("tunnel");
    else if (q.action === "disable") {
      fs.rmSync(token, { force: true });
      stop("tunnel");
    } else if (q.action === "warp") {
      if (!q.enabled) {
        fs.rmSync(flag, { force: true });
        stop("warp");
      } else {
        check(q.accept === true, "WARP terms must be accepted");
        if (!fs.existsSync(config)) {
          const bin = path.join(process.env.PANEL_HOME || root, "bin");
          fs.mkdirSync(bin, { recursive: true });
          for (const tool of ["wgcf", "wireproxy"])
            await exec(
              "python3",
              [
                "ops/release.py",
                tool,
                process.arch === "arm64" ? "arm64" : "amd64",
                bin,
              ],
              { timeout: 180000 },
            );
          process.env.PATH = bin + ":" + process.env.PATH;
          const opts = { cwd: root, timeout: 60000 };
          if (!fs.existsSync(path.join(root, "wgcf-account.toml")))
            await exec("wgcf", ["register", "--accept-tos"], opts);
          await exec("wgcf", ["generate"], opts);
          fs.writeFileSync(
            config + ".new",
            "WGConfig = " +
              root +
              "/wgcf-profile.conf\n[Socks5]\nBindAddress = 127.0.0.1:10809\n[http]\nBindAddress = 127.0.0.1:10808\n",
          );
          await exec("wireproxy", ["-c", config + ".new", "-n"], opts);
          fs.renameSync(config + ".new", config);
        }
        fs.writeFileSync(flag, "1");
        start("warp");
      }
    } else check(false);
    return await status();
  } finally {
    busy = false;
  }
}
module.exports = {
  status,
  manage,
  boot() {
    start("tunnel");
    start("warp");
    fs.watchFile(token, { interval: 2000 }, () => start("tunnel"));
  },
  close() {
    fs.unwatchFile(token);
    stop("tunnel");
    stop("warp");
  },
};
