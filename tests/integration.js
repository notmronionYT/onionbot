const assert = require("node:assert/strict"),
  fs = require("fs"),
  os = require("os"),
  path = require("path"),
  { spawn, execFileSync } = require("child_process");
const data = fs.mkdtempSync(path.join(os.tmpdir(), "onion-")),
  env = {
    ...process.env,
    PANEL_DATA: data,
    PORT: "0",
    HOST: "127.0.0.1",
    ENGINE: "native",
  };
const password = execFileSync(process.execPath, ["server.js", "init-admin"], {
  env,
  encoding: "utf8",
}).trim();
const child = spawn(process.execPath, ["server.js"], {
  env,
  stdio: ["ignore", "pipe", "inherit"],
});
const delay = (n) => new Promise((r) => setTimeout(r, n));
async function test() {
  const output = await new Promise((resolve, reject) => {
    child.stdout.once("data", resolve);
    child.once("exit", () => reject(Error("Server exited")));
  });
  const base =
    "http://127.0.0.1:" + String(output).trim().split(" ").pop() + "/api/";
  let cookie = "";
  async function api(route, body, status = 200, method, headers = {}) {
    const binary = Buffer.isBuffer(body);
    const r = await fetch(base + route, {
      method: method || (body === undefined ? "GET" : "POST"),
      headers: {
        cookie,
        "Content-Type": binary
          ? "application/octet-stream"
          : "application/json",
        "X-Panel": "1",
        ...headers,
      },
      body: binary ? body : JSON.stringify(body),
    });
    if (r.headers.has("set-cookie"))
      cookie = r.headers.get("set-cookie").split(";")[0];
    const x = await r.json();
    assert.equal(r.status, status, route + " " + JSON.stringify(x));
    return x;
  }
  await api("home", undefined, 401);
  await api("login", { name: "admin", password });
  await api("admin/users", { name: "member", password });
  const admin = cookie;
  const { id } = await api("bots", {
    name: "Smoke",
    template: "Node.js",
    ram: 256,
    disk: 128,
    cpu: 100,
  });
  const prefix = "b/" + id + "/",
    file = (op, path, extra = {}, code = 200) =>
      api(prefix + "files", { op, path, ...extra }, code);
  await file("write", "../escape", { text: "x" }, 400);
  await api(prefix + "power", { action: "start" }, 403, undefined, {
    Origin: "https://invalid.example",
  });
  const u = prefix + "upload?path=nested/message.txt&total=7&modified=1";
  await api(u + "&offset=0", Buffer.from("abc"), 200, "PUT");
  assert.equal((await api(u)).offset, 3);
  await api(u + "&offset=0", Buffer.from("bad"), 409, "PUT");
  await api(u + "&offset=3", Buffer.from("defg"), 200, "PUT");
  assert.equal((await file("read", "nested/message.txt")).text, "abcdefg");
  await file("compress", "", { paths: ["nested"], to: "a.tar.gz" });
  await file("extract", "a.tar.gz", { to: "copy" });
  assert.equal((await file("read", "copy/nested/message.txt")).text, "abcdefg");
  const snap = await file("backup", "");
  await file("delete", "", { paths: ["nested"] });
  await file("restore", snap.name);
  assert.equal((await file("read", "nested/message.txt")).text, "abcdefg");
  const dir = path.join(data, "bots", id);
  execFileSync(
    "python3",
    [
      "-c",
      'import zipfile;zipfile.ZipFile("bad.zip","w").writestr("../escape","oops")',
    ],
    { cwd: dir },
  );
  await file("extract", "bad.zip", { to: "new" }, 400);
  fs.symlinkSync("/etc", path.join(dir, "link"));
  await file("read", "link/passwd", {}, 400);
  await api("login", { name: "member", password });
  await api("admin", undefined, 403);
  await api(prefix + "power", { action: "start" }, 404);
  cookie = admin;
  if (process.env.TEST_NATIVE === "1") {
    await api(prefix + "power", { action: "start" });
    await delay(1400);
    assert.match(
      fs.readFileSync(path.join(data, "logs", id + ".log"), "utf8"),
      /Bot online/,
    );
    await api(prefix + "power", { action: "kill" });
  }
  console.log(
    "Authentication, ownership, origin, upload, archive, restore and traversal checks passed",
  );
}
test()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    child.kill();
    await delay(1250);
    fs.rmSync(data, { recursive: true, force: true });
  });
