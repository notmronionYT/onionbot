const { DatabaseSync } = require("node:sqlite"),
  fs = require("fs"),
  path = require("path"),
  crypto = require("crypto");
process.umask(0o077);
const root = path.resolve(process.env.PANEL_DATA || "data");
for (const d of ["bots", "backups", "uploads", "logs"])
  fs.mkdirSync(path.join(root, d), { recursive: true });
const db = new DatabaseSync(path.join(root, "panel.sqlite"));
db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,name TEXT UNIQUE COLLATE NOCASE,hash TEXT,admin INTEGER DEFAULT 0,disabled INTEGER DEFAULT 0,bots INTEGER,ram INTEGER,disk INTEGER);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,uid INTEGER,expires INTEGER);
CREATE TABLE IF NOT EXISTS bots(id TEXT PRIMARY KEY,uid INTEGER,config TEXT);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,time INTEGER,actor TEXT,action TEXT,target TEXT);
CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY,data TEXT);`);
const sql = (q) => db.prepare(q),
  one = (q, ...p) => sql(q).get(...p),
  all = (q, ...p) => sql(q).all(...p),
  run = (q, ...p) => sql(q).run(...p);
const fail = (msg, status = 400) => {
  throw Object.assign(new Error(msg), { safe: status });
};
const check = (v, msg = "Invalid request", s) => {
  if (!v) fail(msg, s);
};
const number = (n, min = 1, max = 1000000) => {
  n = Number(n);
  check(
    Number.isSafeInteger(n) && n >= min && n <= max,
    "Value outside allowed range",
  );
  return n;
};
const settings = () => ({
  name: "Onion VM",
  primary: "#63666d",
  accent: "#d6dadf",
  logo: "",
  background: "",
  canvas: "#09090b",
  surface: "#19191c",
  shade: 65,
  favicon: "",
  footer: "Onion VM · Infrastructure console",
  support: "",
  banner: "",
  signup: false,
  bots: 2,
  ram: 1024,
  disk: 4096,
  ...JSON.parse(one("SELECT data FROM settings")?.data || "{}"),
});
const audit = (actor, action, target = "") =>
  run(
    "INSERT INTO audit(time,actor,action,target) VALUES(?,?,?,?)",
    Date.now(),
    actor,
    action,
    String(target),
  );
const bot = (id) => {
  let row = one("SELECT * FROM bots WHERE id=?", id);
  return row && { ...JSON.parse(row.config), id, uid: row.uid };
};
const dir = (id) => path.join(root, "bots", id);
module.exports = {
  root,
  sql,
  one,
  all,
  run,
  fail,
  check,
  number,
  settings,
  audit,
  bot,
  dir,
  fs,
  path,
  crypto,
};
