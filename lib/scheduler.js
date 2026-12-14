const cron = require("node-cron"),
  { bot, one, all, audit, check } = require("./db"),
  e = require("./engine"),
  files = require("./fileManager");
const tasks = new Map();
function command(b, cmd) {
  const j = e.jobs.get(b.id);
  check(j && !j.stop, "Start the bot first");
  const [exe, args, env] = e.spec(b, cmd, false, true);
  const p = require("child_process").spawn(exe, args, {
    env,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const kill = () => {
    try {
      process.kill(-p.pid, "SIGKILL");
    } catch {}
  };
  j.extra.add(kill);
  p.stdout.on("data", (d) => e.log(b.id, d));
  p.stderr.on("data", (d) => e.log(b.id, d));
  p.on("error", (err) => e.log(b.id, err.message));
  p.on("close", (code) => {
    j.extra.delete(kill);
    e.log(b.id, "Task exit " + code + "\n");
  });
}
function schedule(id) {
  for (const t of tasks.get(id) || []) t.destroy();
  tasks.set(
    id,
    (bot(id)?.tasks || []).map((task) =>
      cron.schedule(
        task.cron,
        async () => {
          const b = bot(id);
          if (
            !b ||
            !one("SELECT id FROM users WHERE id=? AND disabled=0", b.uid)
          )
            return;
          try {
            audit("cron", task.action, id);
            if (task.action === "restart") e.stop(id, false, true);
            else if (task.action === "backup") {
              const running = e.jobs.has(id);
              if (running) {
                e.stop(id);
                for (let i = 0; i < 60 && e.jobs.has(id); i++)
                  await new Promise((r) => setTimeout(r, 250));
              }
              try {
                await files.locked(b, () => files.backup(b));
              } finally {
                if (running && !e.jobs.has(id)) e.start(id);
              }
            } else command(b, task.command);
          } catch (err) {
            e.log(id, "Task failed: " + err.message + "\n");
          }
        },
        { timezone: "UTC", noOverlap: true },
      ),
    ),
  );
}
module.exports = { schedule, command };
