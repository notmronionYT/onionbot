const { one, run, check, settings, crypto, audit } = require("./db");
const derive = require("util").promisify(crypto.scrypt);
const digest = (t) => crypto.createHash("sha256").update(t).digest("hex");
const hash = async (p, s = crypto.randomBytes(16).toString("hex")) => {
  check(
    typeof p === "string" && p.length >= 12 && p.length <= 256,
    "Use 12–256 characters",
  );
  return s + ":" + (await derive(p, s, 64)).toString("hex");
};
async function create(name, password, admin = 0, publicSignup = false) {
  check(
    typeof name === "string" && /^[a-z0-9_.-]{3,32}$/i.test(name),
    "Use 3–32 letters, digits, dots, underscores or hyphens",
  );
  const key = await hash(password),
    s = settings();
  check(!publicSignup || s.signup, "Registration closed", 403);
  check(
    run(
      "INSERT OR IGNORE INTO users(name,hash,admin,bots,ram,disk) VALUES(?,?,?,?,?,?)",
      name,
      key,
      admin,
      admin ? 100 : s.bots,
      admin ? 65536 : s.ram,
      admin ? 524288 : s.disk,
    ).changes,
    "Name taken",
  );
  audit(name, "account created");
}
async function cli(cmd) {
  const p = crypto.randomBytes(24).toString("base64url");
  if (cmd === "init-admin") {
    check(!one("SELECT id FROM users"), "Already initialized");
    await create("admin", p, 1);
  } else {
    check(
      run(
        "UPDATE users SET hash=? WHERE admin=1 AND name=?",
        await hash(p),
        "admin",
      ).changes,
      "Admin missing",
    );
    run(
      "DELETE FROM sessions WHERE uid IN (SELECT id FROM users WHERE admin=1)",
    );
    audit("CLI", "reset admin");
  }
  console.log(p);
}
const token = (req) =>
  digest(
    req.headers.cookie?.match(/(?:^|; *)onion=([a-f0-9]{64})(?:;|$)/)?.[1] ||
      "",
  );
const user = (req) =>
  one(
    "SELECT id,name,admin,bots,ram,disk FROM users JOIN sessions ON users.id=sessions.uid WHERE token=? AND expires>? AND disabled=0",
    token(req),
    Date.now(),
  );
function routes(app) {
  const limit = require("express-rate-limit").rateLimit({
    windowMs: 60000,
    limit: 15,
    standardHeaders: true,
    legacyHeaders: false,
  });
  app.post("/api/login", limit, async (req, res) => {
    let { name, password } = req.body;
    check(typeof name === "string");
    const u = one("SELECT * FROM users WHERE name=?", name);
    const actual = await hash(password, u?.hash.split(":")[0]);
    check(
      u &&
        !u.disabled &&
        crypto.timingSafeEqual(Buffer.from(actual), Buffer.from(u.hash)),
      "Invalid credentials",
      401,
    );
    const t = crypto.randomBytes(32).toString("hex"),
      ttl = 12 * 3600000;
    run("DELETE FROM sessions WHERE expires<=?", Date.now());
    run(
      "INSERT INTO sessions VALUES(?,?,?)",
      digest(t),
      u.id,
      Date.now() + ttl,
    );
    res.cookie("onion", t, {
      httpOnly: true,
      sameSite: "strict",
      secure: req.secure || req.headers["x-forwarded-proto"] === "https",
      maxAge: ttl,
    });
    audit(u.name, "login");
    res.json({ ok: true });
  });
  app.post("/api/signup", limit, async (req, res) => {
    check(settings().signup, "Registration closed", 403);
    await create(req.body.name, req.body.password, 0, true);
    res.json({ ok: true });
  });
  app.use("/api", (req, res, next) => {
    req.user = user(req);
    check(req.user, "Sign in required", 401);
    next();
  });
  app.post("/api/logout", (req, res) => {
    run("DELETE FROM sessions WHERE token=?", token(req));
    res.clearCookie("onion");
    res.json({ ok: true });
  });
}
module.exports = { cli, routes, user, create, hash };
