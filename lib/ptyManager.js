const { WebSocketServer } = require("ws"),
  { spawn } = require("child_process");
const { fs, bot, check, audit } = require("./db"),
  { user } = require("./auth"),
  e = require("./engine");
function attach(server) {
  const w = new WebSocketServer({ noServer: true, maxPayload: 65536 });
  server.on("upgrade", (req, socket, head) => {
    const match = req.url.match(/^\/ws\/([a-f0-9]{24})\/(logs|shell)$/);
    const allowed = () => {
      const u = user(req),
        b = match && bot(match[1]);
      return u && b && (u.admin || u.id === b.uid);
    };
    if (
      !match ||
      !allowed() ||
      !["https://" + req.headers.host, "http://" + req.headers.host].includes(
        req.headers.origin,
      )
    )
      return socket.destroy();
    w.handleUpgrade(req, socket, head, (ws) => {
      const [, id, mode] = match,
        j = e.jobs.get(id);
      const send = (s) => {
        if (ws.readyState === 1) {
          if (ws.bufferedAmount > 2097152) ws.close();
          else ws.send(String(s));
        }
      };
      const timer = setInterval(() => {
        if (!allowed()) ws.close();
      }, 4000);
      let kill = () => {},
        write,
        resize;
      ws.on("error", () => ws.terminate());
      ws.on("close", () => {
        clearInterval(timer);
        e.events.off(id, send);
        kill();
        j?.extra.delete(kill);
      });
      try {
        if (mode === "logs") {
          if (fs.existsSync(e.logPath(id)))
            send(fs.readFileSync(e.logPath(id), "utf8").slice(-120000));
          e.events.on(id, send);
          write = (s) => e.jobs.get(id)?.p.stdin.write(s);
        } else {
          check(j && !j.stop, "Start the bot before opening a shell");
          audit(user(req).name, "shell", id);
          const [cmd, args, env] = e.spec(bot(id), "exec bash -i", true, true);
          try {
            const p = require("node-pty").spawn(cmd, args, {
              env,
              cols: 90,
              rows: 26,
              name: "xterm-256color",
            });
            p.onData(send);
            p.onExit(() => ws.close());
            kill = () => {
              try {
                p.kill();
              } catch {}
            };
            write = (s) => p.write(s);
            resize = (a, b) => p.resize(a, b);
          } catch {
            const quote = (s) => "'" + s.replaceAll("'", "'\\''") + "'";
            const script = fs.existsSync("/usr/bin/script");
            const p = spawn(
              script ? "/usr/bin/script" : cmd,
              script
                ? ["-qfc", [cmd, ...args].map(quote).join(" "), "/dev/null"]
                : args,
              { env, detached: true },
            );
            p.stdout.on("data", send);
            p.stderr.on("data", send);
            p.stdin.on("error", () => {});
            p.on("error", (x) => send(x.message));
            p.on("close", () => ws.close());
            kill = () => {
              try {
                process.kill(-p.pid, "SIGKILL");
              } catch {}
            };
            write = (s) => p.stdin.write(s);
          }
          j.extra.add(kill);
        }
        ws.on("message", (raw) => {
          try {
            check(allowed());
            const m = JSON.parse(raw);
            if (typeof m.input === "string") write(m.input);
            else if (
              Number.isInteger(m.cols) &&
              Number.isInteger(m.rows) &&
              m.cols > 1 &&
              m.rows > 1 &&
              m.cols <= 500 &&
              m.rows <= 200
            )
              resize?.(m.cols, m.rows);
          } catch {
            ws.close();
          }
        });
      } catch (err) {
        send(err.message);
        ws.close();
      }
    });
  });
}
module.exports = attach;
