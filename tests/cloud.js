const assert = require("node:assert/strict"),
  fs = require("fs"),
  os = require("os"),
  path = require("path"),
  { execFileSync } = require("child_process");
const base = fs.mkdtempSync(path.join(os.tmpdir(), "onion-vm-"));
process.env.PANEL_DATA = path.join(base, "data");
const { root, run, dir } = require("../lib/db"),
  cloud = require("../lib/cloud");
async function test() {
  const b = { id: "1234", runtime: "site" };
  run("INSERT INTO users(name,hash) VALUES('tester','x')");
  run("INSERT INTO bots VALUES(?,?,?)", b.id, 1, JSON.stringify(b));
  const folder = dir(b.id);
  fs.mkdirSync(folder);
  const write = (s) => fs.writeFileSync(path.join(folder, "index.html"), s);
  write("first");
  fs.writeFileSync(path.join(folder, ".env"), "secret");
  const q = { action: "publish", domain: "site.example.org" };
  await cloud.publish(b, q);
  const server = cloud.publicSites().listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  try {
    const get = (url = "/", host = q.domain) =>
      new Promise((resolve, reject) =>
        require("http")
          .get(
            {
              host: "127.0.0.1",
              port: server.address().port,
              path: url,
              headers: { Host: host },
            },
            (r) => {
              let data = "";
              r.on("data", (s) => (data += s));
              r.on("end", () => resolve([r.statusCode, data]));
            },
          )
          .on("error", reject),
      );
    assert.deepEqual(await get(), [200, "first"]);
    assert.equal((await get("/.env"))[0], 404);
    assert.equal((await get("/", "wrong.example.org"))[0], 404);
    const version = fs.readdirSync(path.join(root, "releases", b.id))[0];
    write("second");
    assert.deepEqual(await get(), [200, "first"]);
    await cloud.publish(b, q);
    assert.deepEqual(await get(), [200, "second"]);
    await cloud.publish(b, { ...q, action: "rollback", version });
    assert.deepEqual(await get(), [200, "first"]);
    console.log(
      "Publish, private files, domain separation and rollback passed",
    );
  } finally {
    server.close();
  }
  if (process.env.TEST_RESTIC) {
    const repository = path.join(base, "repo"),
      passwordFile = path.join(base, "key");
    fs.writeFileSync(
      passwordFile,
      require("crypto").randomBytes(20).toString("hex"),
    );
    const extra = path.join(base, "extra");
    fs.mkdirSync(extra);
    fs.writeFileSync(path.join(extra, "proof"), "ok");
    fs.writeFileSync(
      path.join(base, "onion-vm.json"),
      JSON.stringify({
        vault: { repository, passwordFile, extraPaths: [extra], keepLast: 2 },
      }),
    );
    execFileSync("restic", ["-r", repository, "-p", passwordFile, "init"]);
    await cloud.vault("backup");
    await cloud.vault("backup");
    await cloud.vault("backup");
    const points = await cloud.vault("list");
    assert.equal(points.length, 4);
    const item = points.find((p) => p.kind === "Panel");
    const restored = await cloud.vault(
      "restore",
      points.find((p) => p.kind === "VPS files").id,
    );
    assert.equal(
      fs.readFileSync(path.join(restored.target, extra, "proof"), "utf8"),
      "ok",
    );
    const { target } = await cloud.vault("restore", item.id);
    assert.equal(
      fs.readFileSync(path.join(target, "bots", b.id, "index.html"), "utf8"),
      "second",
    );
    assert.ok(fs.statSync(path.join(target, "recovery.sqlite")).size);
    execFileSync("python3", [
      "ops/recover.py",
      target,
      path.join(base, "prepared"),
    ]);
    console.log("Encrypted snapshot and verified restore passed");
  }
}
test().finally(() => fs.rmSync(base, { recursive: true, force: true }));
