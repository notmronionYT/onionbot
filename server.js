const {
    root,
    fs,
    path,
    crypto,
    settings,
    check,
    fail,
    one,
    all,
    run,
    number,
    bot,
    dir,
    audit,
  } = require("./lib/db"),
  auth = require("./lib/auth");
if (process.argv[2]) {
  check(
    ["init-admin", "reset-admin"].includes(process.argv[2]),
    "Unknown command",
  );
  auth.cli(process.argv[2]).catch((x) => {
    console.error(x.message);
    process.exitCode = 1;
  });
  return;
}
const express = require("express"),
  os = require("os"),
  app = express(),
  server = require("http").createServer(app);
const e = require("./lib/engine"),
  files = require("./lib/fileManager"),
  network = require("./lib/tunnelManager"),
  scheduler = require("./lib/scheduler");
const json = (fn) => async (req, res) => {
  const result = await fn(req, res);
  if (!res.headersSent) res.json(result ?? {});
};
app.disable("x-powered-by");
app.use(
  require("helmet")({
    strictTransportSecurity: false,
    contentSecurityPolicy: {
      directives: {
        "upgrade-insecure-requests": null,
        "img-src": ["'self'", "https:", "data:"],
        "connect-src": ["'self'"],
      },
    },
  }),
);
app.get("/healthz", (req, res) => res.json({ ok: true }));
for (const [url, file] of Object.entries({
  xterm: "@xterm/xterm/lib/xterm.js",
  "terminal.css": "@xterm/xterm/css/xterm.css",
  fit: "@xterm/addon-fit/lib/addon-fit.js",
  search: "@xterm/addon-search/lib/addon-search.js",
  chart: "chart.js/dist/chart.umd.js",
  "cm.js": "codemirror/lib/codemirror.js",
  "cm.css": "codemirror/lib/codemirror.css",
  "theme.css": "codemirror/theme/material-darker.css",
}))
  app.get("/vendor/" + url, (req, res) =>
    res.sendFile(path.resolve("node_modules", file)),
  );
app.use("/modes", express.static("node_modules/codemirror/mode"));
app.use(express.static("public"));
app.use(
  "/api",
  (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (req.method !== "GET")
      check(
        req.get("X-Panel") === "1" &&
          (!req.headers.origin ||
            [
              "http://" + req.headers.host,
              "https://" + req.headers.host,
            ].includes(req.headers.origin)),
        "Origin rejected",
        403,
      );
    next();
  },
  express.json({ limit: "4mb" }),
);
app.get(
  "/api/session",
  json((req) => ({ signedIn: !!auth.user(req) })),
);
app.get(
  "/api/brand",
  json(() => settings()),
);
auth.routes(app);
const users = () =>
  all("SELECT id,name,admin,disabled,bots,ram,disk FROM users ORDER BY id");
const visible = (u) =>
  u.admin
    ? all("SELECT id FROM bots")
    : all("SELECT id FROM bots WHERE uid=?", u.id);
const templates = {
  "Static site": ["site", "", "index.html"],
  "Node.js": ["node", "node index.js", "index.js"],
  "Discord.js": ["node", "node index.js", "index.js", "discord.js"],
  Baileys: ["node", "node index.js", "index.js", "@whiskeysockets/baileys"],
  Express: ["node", "node index.js", "index.js", "express"],
  "npm start": ["node", "npm start", "index.js"],
  Python: ["python", "python main.py", "main.py"],
  "discord.py": ["python", "python main.py", "main.py", "discord.py"],
  Telethon: ["python", "python main.py", "main.py", "telethon"],
  Pyrogram: ["python", "python main.py", "main.py", "pyrogram"],
  FastAPI: [
    "python",
    "python -m uvicorn main:app",
    "main.py",
    "fastapi\nuvicorn",
  ],
  Bash: ["bash", "bash start.sh", "start.sh"],
  Binary: ["bash", "./bot", "bot"],
};
function seed(id, key) {
  const [runtime, , entry, dep] = templates[key],
    put = (name, s) => fs.writeFileSync(path.join(dir(id), name), s);
  if (runtime === "site")
    return put(
      entry,
      "<!doctype html><meta charset=utf-8><title>My website</title><h1>My website</h1>",
    );
  if (runtime === "node") {
    put(
      "package.json",
      JSON.stringify(
        {
          private: true,
          scripts: { start: "node index.js" },
          dependencies: dep ? { [dep]: "latest" } : {},
        },
        null,
        2,
      ),
    );
    put(
      entry,
      {
        "Discord.js":
          "const {Client,GatewayIntentBits}=require('discord.js');const client=new Client({intents:[GatewayIntentBits.Guilds]});client.once('ready',()=>console.log(client.user.tag));client.login(process.env.TOKEN)",
        Express:
          "const app=require('express')();app.get('/',(req,res)=>res.send('Online'));app.listen(3000)",
        Baileys:
          "(async()=>{const {default:connect,useMultiFileAuthState}=await import('@whiskeysockets/baileys');const {state,saveCreds}=await useMultiFileAuthState('session');const socket=connect({auth:state});socket.ev.on('creds.update',saveCreds);socket.ev.on('connection.update',console.log)})()",
      }[key] ||
        "console.log('Bot online');setInterval(()=>console.log(new Date().toISOString()),60000)",
    );
  } else if (runtime === "python") {
    put("requirements.txt", dep || "");
    put(
      entry,
      {
        "discord.py":
          "import discord, os\nc=discord.Client(intents=discord.Intents.default())\nc.run(os.environ['TOKEN'])",
        FastAPI:
          "from fastapi import FastAPI\napp=FastAPI()\n@app.get('/')\ndef health(): return {'online': True}",
        Telethon:
          "from telethon import TelegramClient\nimport os\nc=TelegramClient('bot',int(os.environ['API_ID']),os.environ['API_HASH']).start(bot_token=os.environ['TOKEN'])\nc.run_until_disconnected()",
        Pyrogram:
          "from pyrogram import Client\nimport os\nClient('bot',api_id=int(os.environ['API_ID']),api_hash=os.environ['API_HASH'],bot_token=os.environ['TOKEN']).run()",
      }[key] || "import time\nprint('Bot online')\nwhile True: time.sleep(60)",
    );
  } else if (key === "Bash")
    put(entry, "echo Online; while true; do sleep 60; done");
}
function quota(uid, id, c) {
  const u = one("SELECT * FROM users WHERE id=? AND disabled=0", uid);
  check(u, "Owner unavailable");
  let ram = c.ram,
    disk = c.disk,
    count = 1;
  for (const row of all("SELECT id FROM bots WHERE uid=? AND id<>?", uid, id)) {
    let b = bot(row.id);
    ram += b.ram;
    disk += b.disk;
    count++;
  }
  check(
    count <= u.bots && ram <= u.ram && disk <= u.disk,
    "Owner quota exceeded",
  );
}
const text = (s, max = 100) => {
  check(
    typeof s === "string" && s.trim() && s.length <= max && !s.includes("\0"),
    "Invalid or missing text",
  );
  return s.trim();
};
app.get(
  "/api/home",
  json(({ user }) => ({
    user,
    engine: e.docker ? "Docker" : "Native",
    templates: Object.keys(templates),
    bots: visible(user).map(({ id }) => ({
      ...bot(id),
      limit: bot(id).ram,
      diskLimit: bot(id).disk,
      cpuLimit: bot(id).cpu,
      ...e.stats(id),
    })),
  })),
);
let last = os.cpus(),
  cpu = 0;
setInterval(() => {
  const now = os.cpus(),
    sum = (a) =>
      a.reduce(
        (n, c) => n + Object.values(c.times).reduce((a, b) => a + b, 0),
        0,
      ),
    idle = (a) => a.reduce((n, c) => n + c.times.idle, 0);
  cpu =
    100 * (1 - (idle(now) - idle(last)) / Math.max(1, sum(now) - sum(last)));
  last = now;
}, 2500).unref();
function system() {
  const s = fs.statfsSync(root);
  let rx = 0,
    tx = 0;
  for (const line of fs
    .readFileSync("/proc/net/dev", "utf8")
    .split("\n")
    .slice(2)) {
    if (!line.includes(":") || line.trim().startsWith("lo:")) continue;
    const a = line.split(":")[1].trim().split(/\s+/);
    rx += Number(a[0]);
    tx += Number(a[8]);
  }
  return {
    cpu,
    rx,
    tx,
    ram: os.totalmem() - os.freemem(),
    total: os.totalmem(),
    load: os.loadavg(),
    uptime: os.uptime(),
    disk: (s.blocks - s.bfree) * s.bsize,
    capacity: s.blocks * s.bsize,
  };
}
app.get(
  "/api/stats",
  json(({ user }) => ({
    bots: visible(user).map(({ id }) => ({ id, ...e.stats(id) })),
    host: user.admin ? system() : null,
  })),
);
app.post(
  "/api/password",
  json(async ({ user, body: q }) => {
    const h = await auth.hash(q.password);
    run("UPDATE users SET hash=? WHERE id=?", h, user.id);
    run("DELETE FROM sessions WHERE uid=?", user.id);
    audit(user.name, "change password");
  }),
);
app.post(
  "/api/bots",
  json(({ user, body: q }) => {
    const uid = user.admin && q.uid ? number(q.uid) : user.id,
      id = crypto.randomBytes(12).toString("hex");
    check(Object.hasOwn(templates, q.template));
    const [runtime, command] = templates[q.template];
    if (runtime === "site")
      check(user.admin && uid === user.id, "Admin only", 403);
    const c = {
      name: text(q.name, 48),
      runtime,
      command,
      template: q.template,
      version: "default",
      ram: number(q.ram, 64),
      disk: number(q.disk, 64),
      cpu: number(q.cpu, 10, user.admin ? 3200 : 100),
      install: !!templates[q.template][3],
      auto: false,
      restart: false,
      warp: false,
      tasks: [],
    };
    quota(uid, id, c);
    fs.mkdirSync(dir(id));
    seed(id, q.template);
    run("INSERT INTO bots VALUES(?,?,?)", id, uid, JSON.stringify(c));
    audit(user.name, "create bot", id);
    return { id };
  }),
);
app.use("/api/admin", (req, res, next) => {
  check(req.user.admin, "Admin only", 403);
  next();
});
const cloud = require("./lib/cloud");
cloud.routes(app, json);
let sitesServer;
app.get(
  "/api/admin",
  json(() => ({
    users: users(),
    audit: all("SELECT * FROM audit ORDER BY id DESC LIMIT 150"),
    host: system(),
  })),
);
const quotas = (q) => ({
  bots: number(q.bots, 0, 1000),
  ram: number(q.ram, 0),
  disk: number(q.disk, 0, 10000000),
});
app.post(
  "/api/admin/users",
  json(async ({ user, body: q }) => {
    if (!q.id) {
      await auth.create(q.name, q.password);
      audit(user.name, "create user", q.name);
      return;
    }
    const id = number(q.id),
      v = quotas(q);
    check(
      one("SELECT id FROM users WHERE id=? AND admin=0", id),
      "Cannot edit administrator",
    );
    run(
      "UPDATE users SET bots=?,ram=?,disk=?,disabled=? WHERE id=?",
      v.bots,
      v.ram,
      v.disk,
      +!!q.disabled,
      id,
    );
    if (q.disabled) {
      run("DELETE FROM sessions WHERE uid=?", id);
      for (const row of all("SELECT id FROM bots WHERE uid=?", id))
        e.stop(row.id, true);
    }
    audit(user.name, "update account", id);
  }),
);
app.post(
  "/api/admin/settings",
  json(({ user, body: q }) => {
    const s = { ...quotas(q), signup: !!q.signup, name: text(q.name, 48) };
    s.shade = number(q.shade ?? 65, 0, 95);
    q.canvas ??= "#09090b";
    q.surface ??= "#19191c";
    for (const k of ["primary", "accent", "canvas", "surface"]) {
      check(/^#[a-f0-9]{6}$/i.test(q[k]));
      s[k] = q[k];
    }
    for (const k of [
      "logo",
      "favicon",
      "background",
      "support",
      "banner",
      "footer",
    ]) {
      const v = String(q[k] || "");
      if (["logo", "favicon", "background", "support"].includes(k) && v)
        check(
          /^https:\/\//.test(v) ||
            (k !== "support" &&
              /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(
                v,
              )),
          "Use HTTPS or a PNG, JPEG, GIF or WebP upload",
        );
      check(
        v.length <=
          (["logo", "favicon", "background"].includes(k) ? 1100000 : 500),
      );
      s[k] = v;
    }
    run("INSERT OR REPLACE INTO settings VALUES(1,?)", JSON.stringify(s));
    audit(user.name, "branding");
    return s;
  }),
);
app.get(
  "/api/admin/network",
  json(() => network.status()),
);
app.post(
  "/api/admin/network",
  json(({ user, body }) => {
    audit(user.name, "network settings");
    return network.manage(body);
  }),
);
app.use("/api/b/:id", (req, res, next) => {
  const b = bot(req.params.id);
  check(b && (req.user.admin || req.user.id === b.uid), "Bot unavailable", 404);
  if (b.runtime === "site")
    check(
      req.user.admin &&
        ["/files", "/upload", "/download", "/delete"].includes(req.path),
      "Website workspace only",
      403,
    );
  req.bot = b;
  if (req.method === "POST" && !["/upload", "/files"].includes(req.path))
    audit(req.user.name, req.path, b.id);
  next();
});
app.post(
  "/api/b/:id/power",
  json(({ bot: b, body: q, user }) => {
    check(["start", "stop", "restart", "kill"].includes(q.action));
    audit(user.name, q.action, b.id);
    if (q.action === "start") e.start(b.id);
    else e.stop(b.id, q.action === "kill", q.action === "restart");
  }),
);
app.post(
  "/api/b/:id/config",
  json(({ bot: b, body: q, user }) => {
    e.idle(b.id);
    const { id, uid, ...c } = b;
    c.name = text(q.name, 48);
    c.command = text(q.command, 2048);
    check(
      (c.runtime === "python"
        ? ["default", "3.10", "3.11", "3.12", "3.13", "3.14"]
        : ["default", "20", "22", "24"]
      ).includes(q.version),
    );
    c.version = q.version;
    for (const k of ["install", "auto", "restart", "warp"]) c[k] = !!q[k];
    c.ram = number(q.ram, 64);
    c.disk = number(q.disk, 64);
    c.cpu = number(q.cpu, 10, user.admin ? 3200 : Math.max(100, b.cpu));
    check(Array.isArray(q.tasks) && q.tasks.length <= 12);
    c.tasks = q.tasks.map((t) => {
      check(
        typeof t.cron === "string" &&
          t.cron.length < 80 &&
          t.cron.trim().split(/\s+/).length === 5 &&
          require("node-cron").validate(t.cron) &&
          ["command", "backup", "restart"].includes(t.action),
        "Invalid UTC cron",
      );
      return {
        cron: t.cron,
        action: t.action,
        command: t.action === "command" ? text(t.command, 1024) : "",
      };
    });
    quota(uid, id, c);
    run("UPDATE bots SET config=? WHERE id=?", JSON.stringify(c), id);
    scheduler.schedule(id);
  }),
);
app.post(
  "/api/b/:id/delete",
  json(({ bot: b }) => {
    e.idle(b.id);
    e.stop(b.id);
    run("DELETE FROM sites WHERE id=?", b.id);
    fs.rmSync(path.join(root, "releases", b.id), {
      recursive: true,
      force: true,
    });
    run("DELETE FROM bots WHERE id=?", b.id);
    scheduler.schedule(b.id);
    for (const f of [
      dir(b.id),
      files.backupDir(b),
      path.join(root, "uploads", b.id),
      e.logPath(b.id),
    ])
      fs.rmSync(f, { force: true, recursive: true });
  }),
);
app.get(
  "/api/b/:id/env",
  json(({ bot: b }) => {
    e.idle(b.id);
    const raw = e.cleanFile(b);
    return { raw, vars: require("dotenv").parse(raw) };
  }),
);
app.get("/api/b/:id/log", (req, res) =>
  res.download(e.logPath(req.bot.id), "console.log"),
);
app.all(
  "/api/b/:id/upload",
  json((req) => {
    check(["GET", "PUT", "DELETE"].includes(req.method));
    return files.locked(req.bot, () => files.upload(req, req.bot));
  }),
);
app.post(
  "/api/b/:id/files",
  json((req, res) =>
    files.locked(req.bot, () => {
      const q = req.body;
      if (!["list", "read", "backups"].includes(q.op))
        audit(req.user.name, "file " + text(q.op, 30), req.bot.id);
      return files.files(req.bot, q, res);
    }),
  ),
);
app.get(
  "/api/b/:id/download",
  json((req, res) =>
    files.locked(req.bot, () =>
      files.files(
        req.bot,
        {
          op: req.query.snapshot ? "snapshot" : "download",
          path: req.query.path,
        },
        res,
      ),
    ),
  ),
);
app.post(
  "/api/b/:id/import",
  json(({ bot: b, body: q }) => {
    const url = new URL(q.url);
    check(
      url.protocol === "https:" && !url.username && !url.password,
      "Public HTTPS URLs only",
    );
    const name = text(q.name, 100);
    check(/^[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(name));
    const arg = "'" + url.href.replaceAll("'", "%27") + "'";
    scheduler.command(
      b,
      q.git
        ? "git clone --depth=1 -- " + arg + " " + name
        : "curl -fSL --proto =https --proto-redir =https --max-time 600 -o " +
            name +
            " " +
            arg,
    );
  }),
);
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (!err.safe) console.error(err.code || err.name);
  res.status(err.safe || err.status || 500).json({
    error: err.safe
      ? err.message
      : err.code === "ENOENT"
        ? "File or executable not found"
        : "Operation failed. Check permissions, dependencies and service logs.",
  });
});
require("./lib/ptyManager")(server);
server.listen(
  Number(process.env.PORT || 8080),
  process.env.HOST || "127.0.0.1",
  () => {
    network.boot();
    sitesServer = cloud.boot();
    for (const { id } of all("SELECT id FROM bots")) {
      e.recover(id);
      scheduler.schedule(id);
      if (bot(id).auto)
        try {
          e.start(id);
        } catch (err) {
          e.log(id, err.message);
        }
    }
    console.log("Onion VM listening on " + server.address().port);
  },
);
function shutdown() {
  network.close();
  sitesServer?.close();
  for (const id of e.jobs.keys()) e.stop(id, true);
  server.close();
  setTimeout(() => process.exit(), 1000).unref();
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
