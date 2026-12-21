const {
  fs,
  path,
  root,
  run,
  one,
  all,
  check,
  audit,
  bot,
  dir,
  crypto,
} = require("./db");
const files = require("./fileManager"),
  express = require("express");
const exec = require("util").promisify(require("child_process").execFile);
const configFile =
  process.env.ONION_CONFIG || path.join(path.dirname(root), "onion-vm.json");
function config() {
  if (!fs.existsSync(configFile)) return {};
  check(
    !(fs.statSync(configFile).mode & 0o077),
    "Protect onion-vm.json with chmod 600",
  );
  return JSON.parse(fs.readFileSync(configFile, "utf8"));
}
const releases = path.join(root, "releases");
fs.mkdirSync(releases, { recursive: true });
run(
  "CREATE TABLE IF NOT EXISTS sites(id TEXT PRIMARY KEY REFERENCES bots(id) ON DELETE CASCADE, domain TEXT UNIQUE, version TEXT)",
);
const versions = (id) =>
  fs.existsSync(path.join(releases, id))
    ? fs
        .readdirSync(path.join(releases, id))
        .filter((n) => /^\d+$/.test(n))
        .sort()
        .reverse()
    : [];
function publicSites() {
  const web = express();
  web.disable("x-powered-by");
  web.use((req, res, next) => {
    const s = one(
      "SELECT sites.id,version FROM sites JOIN bots ON bots.id=sites.id JOIN users ON users.id=bots.uid WHERE disabled=0 AND domain=?",
      req.hostname?.toLowerCase() || "",
    );
    if (!s?.version) return res.sendStatus(404);
    res.set({
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Cache-Control": "no-cache",
    });
    express.static(path.join(releases, s.id, s.version), {
      dotfiles: "deny",
      extensions: ["html"],
    })(req, res, next);
  });
  return web;
}
async function publish(b, q) {
  const id = b.id,
    domain = String(q.domain || "")
      .trim()
      .toLowerCase();
  if (q.action === "unpublish") {
    run("DELETE FROM sites WHERE id=?", id);
    return;
  }
  check(
    domain.length <= 253 &&
      /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain),
    "Enter a domain without https or path",
  );
  check(
    !one("SELECT id FROM sites WHERE domain=? AND id<>?", domain, id),
    "Domain already in use",
  );
  let version = q.version;
  if (q.action === "publish") {
    const src = dir(id);
    check(
      fs
        .lstatSync(path.join(src, "index.html"), { throwIfNoEntry: false })
        ?.isFile(),
      "Add index.html to the root first",
    );
    version = String(Date.now());
    const out = path.join(releases, id, version);
    try {
      await fs.promises.cp(src, out, {
        recursive: true,
        filter: (f) => {
          if (f === src) return true;
          if (
            /^(\.|node_modules$)|\.(key|pem|sqlite|env|db|bak|zip|gz)$/i.test(
              path.basename(f),
            )
          )
            return false;
          const stat = fs.lstatSync(f);
          check(stat.isDirectory() || stat.isFile(), "Links are prohibited");
          return true;
        },
      });
    } catch (err) {
      fs.rmSync(out, { recursive: true, force: true });
      throw err;
    }
  } else
    check(
      q.action === "rollback" && versions(id).includes(version),
      "Unknown release",
    );
  run("INSERT OR REPLACE INTO sites VALUES(?,?,?)", id, domain, version);
  for (const old of versions(id)
    .filter((n) => n !== version)
    .slice(4))
    await fs.promises.rm(path.join(releases, id, old), { recursive: true });
}
const opts = { timeout: 45000, maxBuffer: 8388608 };
async function pve(p, url, post) {
  const base = new URL(p.url);
  check(base.protocol === "https:", "HTTPS required");
  const r = await fetch(base.origin + "/api2/json" + url, {
    headers: { Authorization: "PVEAPIToken=" + p.token },
    method: post ? "POST" : "GET",
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
  check(r.ok, "Proxmox HTTP " + r.status, 502);
  return (await r.json()).data;
}
async function aws(p, args) {
  const r = await exec(
    "aws",
    [
      "ec2",
      ...args,
      "--region",
      p.region,
      "--profile",
      p.profile || "default",
      "--output",
      "json",
    ],
    { ...opts, env: { ...process.env, AWS_PAGER: "" } },
  );
  return JSON.parse(r.stdout || "{}");
}
async function machines(p) {
  if (p.type === "ec2") {
    const data = await aws(p, ["describe-instances"]);
    return data.Reservations.flatMap((x) =>
      x.Instances.map((v) => ({
        id: v.InstanceId,
        name: v.Tags?.find((t) => t.Key === "Name")?.Value || v.InstanceId,
        state: v.State.Name,
        detail: [v.InstanceType, v.PublicIpAddress || v.PrivateIpAddress].join(
          " · ",
        ),
      })),
    );
  }
  check(p.type === "pve", "Unknown provider");
  return (await pve(p, "/cluster/resources?type=vm"))
    .filter((v) => ["qemu", "lxc"].includes(v.type) && !v.template)
    .map((v) => ({
      id: v.type + "/" + v.vmid,
      name: v.name,
      state: v.status,
      node: v.node,
      detail:
        v.node +
        " · " +
        Math.round(v.cpu * 100 || 0) +
        "% CPU · " +
        Math.round(v.mem / 1048576 || 0) +
        " MB",
    }));
}
async function action(p, q) {
  const v = (await machines(p)).find((m) => m.id === q.id);
  check(
    v && ["start", "shutdown", "reboot", "backup"].includes(q.action),
    "Unknown resource or action",
  );
  if (p.type === "ec2") {
    if (q.action === "backup")
      return (
        await aws(p, [
          "create-image",
          "--instance-id",
          v.id,
          "--name",
          "onion-" + v.id + "-" + Date.now(),
        ])
      ).ImageId;
    await aws(p, [
      (q.action === "shutdown" ? "stop" : q.action) + "-instances",
      "--instance-ids",
      v.id,
    ]);
    return "Request submitted";
  }
  const node = "/nodes/" + encodeURIComponent(v.node);
  const [type, id] = v.id.split("/");
  check(/^\d+$/.test(id));
  if (q.action === "backup") {
    check(p.storage, "Configure Proxmox backup storage first");
    return pve(
      p,
      node +
        "/vzdump?" +
        new URLSearchParams({ vmid: id, storage: p.storage, mode: "snapshot" }),
      true,
    );
  }
  return pve(p, node + "/" + type + "/" + id + "/status/" + q.action, true);
}
const state = { busy: false },
  vaultLog = () => one("SELECT * FROM vault ORDER BY at DESC LIMIT 1");
run(
  "CREATE TABLE IF NOT EXISTS vault(at INTEGER PRIMARY KEY, result TEXT, snapshot TEXT)",
);
async function vault(mode, id) {
  const v = config().vault;
  check(v?.repository && v.passwordFile, "Configure the external vault first");
  check(!state.busy, "Vault busy", 409);
  state.busy = true;
  const stage = path.join(root, "recovery.sqlite");
  try {
    const restic = async (args) =>
      (
        await exec("restic", args, {
          ...opts,
          timeout: 7200000,
          cwd: root,
          env: {
            ...process.env,
            ...v.environment,
            RESTIC_REPOSITORY: v.repository,
            RESTIC_PASSWORD_FILE: v.passwordFile,
          },
        })
      ).stdout;
    const points = async () =>
      JSON.parse(
        await restic([
          "snapshots",
          "--json",
          "--tag",
          "onion-vm",
          "--tag",
          "onion-vps",
        ]),
      )
        .filter(
          (x) => x.tags?.includes("onion-vm") || x.tags?.includes("onion-vps"),
        )
        .sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
    if (mode === "list")
      return (await points())
        .slice(-50)
        .reverse()
        .map((x) => ({
          id: x.id,
          time: x.time,
          host: x.hostname,
          kind: x.tags.includes("onion-vps") ? "VPS files" : "Panel",
        }));
    if (mode === "restore") {
      check(/^[a-f0-9]{64}$/.test(id), "Invalid snapshot");
      check(
        (await points()).some((p) => p.id === id),
        "Snapshot unavailable",
      );
      const target = fs.mkdtempSync(path.join(path.dirname(root), "restored-"));
      await restic(["restore", id, "--verify", "--target", target]);
      return { target };
    }
    check(mode === "backup");
    fs.rmSync(stage, { force: true });
    run("VACUUM INTO ?", stage);
    const data = await restic([
      "backup",
      "--json",
      "--quiet",
      "--tag",
      "onion-vm",
      "recovery.sqlite",
      "bots",
      "releases",
      "backups",
    ]);
    const summary = data
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line))
      .find((x) => x.snapshot_id);
    check(summary, "No recovery point returned");
    await restic(["cat", "snapshot", summary.snapshot_id]);
    const tags = ["onion-vm"];
    if (v.extraPaths?.length) {
      check(
        Array.isArray(v.extraPaths) &&
          v.extraPaths.every(
            (f) =>
              path.isAbsolute(f) &&
              fs.statSync(f).isDirectory() &&
              !path.resolve(root).startsWith(fs.realpathSync(f) + "/") &&
              fs.realpathSync(f) !== "/" &&
              fs.realpathSync(f) !== root,
          ),
        "Review VPS directories",
      );
      await restic([
        "backup",
        "--quiet",
        "--tag",
        "onion-vps",
        "--exclude",
        v.passwordFile,
        "--exclude",
        configFile,
        "--exclude",
        v.environment?.RCLONE_CONFIG ||
          path.join(path.dirname(root), "rclone.conf"),
        "--",
        ...v.extraPaths,
      ]);
      tags.push("onion-vps");
    }
    let result = "Saved";
    if (Number.isInteger(v.keepLast) && v.keepLast >= 2) {
      try {
        await restic(["check"]);
        for (const tag of tags)
          await restic([
            "forget",
            "--tag",
            tag,
            "--host",
            require("os").hostname(),
            "--group-by",
            "host,paths",
            "--keep-last",
            String(v.keepLast),
            "--prune",
          ]);
      } catch {
        result = "Saved · verification or retention needs attention";
      }
    }
    run(
      "INSERT INTO vault VALUES(?,?,?)",
      Date.now(),
      result,
      summary.snapshot_id,
    );
    return { snapshot: summary.snapshot_id };
  } catch (err) {
    if (mode === "backup")
      run("INSERT INTO vault VALUES(?,?,?)", Date.now(), "Failed", "");
    check(
      false,
      "Vault operation failed. Check repository, keys, space and restic version.",
      502,
    );
  } finally {
    fs.rmSync(stage, { force: true });
    state.busy = false;
  }
}
function routes(app, json) {
  app.get(
    "/api/admin/cloud",
    json(async () => {
      const c = config();
      return {
        providers: await Promise.all(
          (c.providers || []).map(async (p, index) => {
            try {
              return {
                index,
                name: p.name,
                type: p.type,
                items: await machines(p),
              };
            } catch {
              return {
                index,
                name: p.name,
                type: p.type,
                error: true,
                items: [],
              };
            }
          }),
        ),
        vault: !!c.vault,
        last: vaultLog(),
        busy: state.busy,
        minutes: c.vault?.minutes,
        keepLast: c.vault?.keepLast,
      };
    }),
  );
  app.post(
    "/api/admin/cloud",
    json(async ({ user, body: q }) => {
      const p = config().providers?.[Number(q.provider)];
      check(p);
      audit(
        user.name,
        "VM " + String(q.action).slice(0, 20),
        p.name + " " + String(q.id).slice(0, 80),
      );
      return { result: await action(p, q) };
    }),
  );
  app.post(
    "/api/admin/vault",
    json(({ user, body: q }) => {
      audit(user.name, "vault " + String(q.mode).slice(0, 16));
      return vault(q.mode, q.id);
    }),
  );
  app.get(
    "/api/admin/sites/:id",
    json(({ params: { id } }) => {
      check(bot(id)?.runtime === "site");
      return {
        ...one("SELECT * FROM sites WHERE id=?", id),
        versions: versions(id),
      };
    }),
  );
  app.post(
    "/api/admin/sites/:id",
    json(({ params: { id }, user, body: q }) => {
      const b = bot(id);
      check(b?.runtime === "site");
      audit(user.name, "site " + String(q.action).slice(0, 16), id);
      return files.locked(b, () => publish(b, q));
    }),
  );
}
function boot() {
  const web = publicSites().listen(
    Number(process.env.SITES_PORT || 8081),
    "127.0.0.1",
  );
  web.on("error", (e) => console.error("Website listener unavailable", e.code));
  setInterval(() => {
    try {
      const minutes = Number(config().vault?.minutes);
      if (
        minutes >= 5 &&
        !state.busy &&
        Date.now() - (vaultLog()?.at || 0) >= minutes * 60000
      )
        vault("backup").catch(() => console.error("Scheduled backup failed"));
    } catch {
      console.error("Check cloud configuration");
    }
  }, 60000).unref();
  return web;
}
module.exports = { routes, boot, publicSites, publish, vault };
