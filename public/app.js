"use strict";
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const svg = (d) =>
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
  d +
  '"/></svg>';
const icons = {
  home: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  bots: "M4 7h16v13H4z M12 7V3 M8 12v2 M16 12v2 M10 17h4 M1 12v3 M23 12v3",
  admin: "M12 2L3 6v6q1 6 9 10 8-4 9-10V6z M8 12l3 3 5-6",
  brand: "M3 17L17 3l4 4-14 14H3z M14 6l4 4",
  network: "M2 9q10-10 20 0 M5 13q7-7 14 0 M9 17q3-3 6 0 M12 21h.1",
  account: "M12 3a4 4 0 1 0 .01 0 M4 21v-2a8 5 0 0 1 16 0v2",
  logout: "M9 4H3v16h6 M8 12h13 M16 7l5 5-5 5",
  mark: "M12 2L2 8l10 6 10-6z M2 12l10 6 10-6 M2 16l10 6 10-6",
};
let brand,
  home,
  b,
  chart,
  socket,
  term,
  fit,
  serial = 0,
  toastTimer,
  active = "",
  previous,
  modal = $("#modal");
const app = $("#app"),
  fmt = (n) => Number(n || 0).toFixed(1),
  bytes = (n) =>
    n >= 1073741824
      ? fmt(n / 1073741824) + " GB"
      : n >= 1048576
        ? fmt(n / 1048576) + " MB"
        : n >= 1024
          ? fmt(n / 1024) + " KB"
          : n + " B",
  time = (t) =>
    Math.floor(t / 3600) +
    "h " +
    Math.floor((t % 3600) / 60) +
    "m " +
    Math.floor(t % 60) +
    "s";
function toast(s) {
  const t = $("#toast");
  (modal.open ? modal : document.body).append(t);
  t.textContent = s;
  t.style.display = "block";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.style.display = "none"), 4000);
}
modal.onclose = () => {
  if ($("#toast")) document.body.append($("#toast"));
};
window.onunhandledrejection = (ev) => {
  toast(ev.reason.message);
  ev.preventDefault();
};
async function api(route, data, options = {}) {
  const r = await fetch("/api/" + route, {
    method: data === undefined ? "GET" : "POST",
    headers: { "X-Panel": "1", "Content-Type": "application/json" },
    body: JSON.stringify(data),
    ...options,
  });
  if (r.status === 401 && route !== "login") {
    login();
    throw Error("Please sign in");
  }
  const result = await r
    .json()
    .catch(() => ({ error: "Request failed (" + r.status + ")" }));
  if (!r.ok) throw Error(result.error || "Request failed");
  return result;
}
const field = (name, title, v = "", type = "text", attrs = "") =>
  "<label>" +
  esc(title) +
  '<input name="' +
  name +
  '" type="' +
  type +
  '" value="' +
  esc(v) +
  '" ' +
  attrs +
  "></label>";
const select = (name, title, opts, v) =>
  "<label>" +
  esc(title) +
  '<select name="' +
  name +
  '">' +
  opts
    .map((x) => {
      const [a, l] = Array.isArray(x) ? x : [x, x];
      return (
        '<option value="' +
        esc(a) +
        '" ' +
        (a == v ? "selected" : "") +
        ">" +
        esc(l) +
        "</option>"
      );
    })
    .join("") +
  "</select></label>";
const tick = (name, title, v) =>
  '<label><input type="checkbox" name="' +
  name +
  '" ' +
  (v ? "checked" : "") +
  "> " +
  esc(title) +
  "</label>";
const btn = (id, t, c = "") =>
  '<button type="button" id="' + id + '" class="' + c + '">' + t + "</button>";
const submit = (t) => '<button class="primary">' + t + "</button>";
const formData = (f) => {
  const d = Object.fromEntries(new FormData(f));
  for (const el of f.querySelectorAll("[type=checkbox]"))
    d[el.name] = el.checked;
  return d;
};
function bind(selector, fn) {
  $(selector).onsubmit = async (ev) => {
    ev.preventDefault();
    const f = ev.currentTarget;
    const button = ev.submitter;
    if (button) button.disabled = true;
    try {
      await fn(formData(f), f);
    } finally {
      if (button) button.disabled = false;
    }
  };
}
function dialog(title, body, fn, action = "Save", wide = false) {
  if ($("#toast")) document.body.append($("#toast"));
  modal.className = wide ? "wide" : "";
  modal.innerHTML =
    '<form id="popup"><div class="spread"><h2>' +
    esc(title) +
    "</h2>" +
    btn("close", "×", "plain") +
    "</div>" +
    body +
    "<hr>" +
    submit(action) +
    "</form>";
  modal.showModal();
  $("#close").onclick = () => modal.close();
  bind("#popup", async (d, f) => {
    await fn(d, f);
    modal.close();
  });
}
function theme(s) {
  document.title = s.name;
  $("#icon").href = s.favicon || s.logo || "data:,";
  const style = document.documentElement.style;
  style.setProperty("--bg", s.canvas);
  style.setProperty("--panel", s.surface);
  style.setProperty("--shade", s.background ? Number(s.shade) / 100 : 0);
  const bg = s.background || "";
  style.setProperty(
    "--wall",
    /^(https:\/\/|data:image\/)/i.test(bg)
      ? "url(" + JSON.stringify(bg) + ")"
      : "none",
  );
  const rgb = s.primary
    .slice(1)
    .match(/../g)
    .map((n) => parseInt(n, 16));
  style.setProperty(
    "--on-primary",
    rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114 > 156 ? "#09090b" : "#fff",
  );
  document.documentElement.style.setProperty("--p", s.primary);
  document.documentElement.style.setProperty("--a", s.accent);
}
const logo = () =>
  '<div class="brand">' +
  (brand.logo
    ? '<img src="' + esc(brand.logo) + '" alt="">'
    : '<span class="mark">' + svg(icons.mark) + "</span>") +
  esc(brand.name) +
  "</div>";
function cleanup() {
  socket?.close();
  socket = null;
  term?.dispose();
  term = null;
  fit = null;
  chart?.destroy();
  chart = null;
  previous = null;
  b = null;
  home = null;
}
function login(signup = false) {
  cleanup();
  modal.close();
  app.innerHTML =
    '<div class="login"><form class="card" id="login">' +
    logo() +
    "<h1>" +
    (signup ? "Create account" : "Welcome back") +
    "</h1><p>One workspace for servers, websites and bots.</p>" +
    field("name", "Username", "", "text", "required autocomplete=username") +
    field("password", "Password", "", "password", "minlength=12 required") +
    submit(signup ? "Create account" : "Sign in") +
    (brand.signup
      ? btn("switch", signup ? "Sign in" : "Create an account", "plain")
      : "") +
    "<footer>" +
    esc(brand.footer) +
    "</footer></form></div>";
  if (brand.signup) $("#switch").onclick = () => login(!signup);
  bind("#login", async (d) => {
    if (signup) await api("signup", d);
    await api("login", d);
    location.hash = "home";
    await render();
  });
}
const status = (x) =>
  '<span class="pill ' +
  (x.status === "Running" ? "online" : "muted") +
  '"><i class="dot"></i>' +
  esc(x.status) +
  "</span>";
const nav = (id, t) =>
  '<a class="nav ' +
  (active === id ? "selected" : "") +
  '" href="#' +
  id +
  '">' +
  svg(icons[id]) +
  t +
  "</a>";
const card = (t, v, sub = "") =>
  '<div class="card"><small>' +
  t +
  '</small><div class="metric tabular-nums">' +
  v +
  "</div>" +
  sub +
  "</div>";
const bar = (n, total) =>
  '<div class="track"><i style="width:' +
  Math.min(100, (n * 100) / (total || 1)) +
  '%"></i></div>';
const title = (t, extra = "") =>
  '<div class="spread"><h1>' + esc(t) + "</h1>" + extra + "</div>";
const view = (html) => {
  $("section").innerHTML = html;
};
async function render() {
  const generation = ++serial;
  cleanup();
  modal.close();
  brand = await api("brand");
  theme(brand);
  if (!(await api("session")).signedIn) {
    login();
    return;
  }
  const data = await api("home");
  if (generation !== serial) return;
  home = data;
  const [page, id, tab] = location.hash.slice(1).split("/");
  active = page || "home";
  const u = home.user;
  b = home.bots.find((x) => x.id === id);
  app.innerHTML =
    "<aside>" +
    logo() +
    '<div class="eyebrow">Workspace</div>' +
    nav("home", "Overview") +
    (u.admin
      ? nav("fleet", "Virtual machines") +
        nav("sites", "Websites") +
        nav("vault", "Master backup")
      : "") +
    nav("bots", "Bot hosting") +
    nav("account", "Account") +
    (u.admin
      ? '<div class="eyebrow">Administration</div>' +
        nav("admin", "Users & activity") +
        nav("brand", "Appearance") +
        nav("network", "Networking")
      : "") +
    '<div class="bottom">' +
    (brand.support
      ? '<a class="nav" href="' +
        esc(brand.support) +
        '" target="_blank" rel="noopener">Support ↗</a>'
      : "") +
    '<hr><div class="spread"><div class="row"><span class="avatar">' +
    esc(u.name[0].toUpperCase()) +
    "</span><div>" +
    esc(u.name) +
    "<br><small>" +
    (u.admin ? "Administrator" : "Member") +
    "</small></div></div>" +
    btn("logout", svg(icons.logout), "plain") +
    '</div></div></aside><main><header class="spread"><div class="row">' +
    btn("menu", "☰", "mobile") +
    '<span class="muted font-medium">Workspace</span> / ' +
    esc(
      b?.name ||
        {
          home: "Overview",
          bots: "My bots",
          admin: "Administration",
          fleet: "Virtual machines",
          sites: "Websites",
          vault: "Master backup",
          network: "Networking",
          brand: "Appearance",
          account: "Account",
        }[active] ||
        "Overview",
    ) +
    '</div><span class="pill online tracking-wide"><i class="dot"></i>' +
    home.engine +
    " engine</span></header>" +
    (brand.banner
      ? '<div class="notice">' + esc(brand.banner) + "</div>"
      : "") +
    "<section></section><footer>" +
    esc(brand.footer) +
    "</footer></main>";
  $("#menu").onclick = () => $("aside").classList.toggle("open");
  $("main").onpointerdown = (ev) => {
    if (!ev.target.closest("#menu")) $("aside").classList.remove("open");
  };
  $("#logout").onclick = async () => {
    await api("logout", {});
    login();
  };
  if (b?.runtime === "site") await sitePage(tab);
  else if (u.admin && active === "sites") sitesPage();
  else if (u.admin && active === "fleet") await fleetPage();
  else if (u.admin && active === "vault") await vaultPage();
  else if (b) await botPage(tab || "console");
  else if (u.admin && active === "admin") await admin();
  else if (u.admin && active === "brand") branding();
  else if (u.admin && active === "network") await networking();
  else if (active === "account") {
    view(
      '<form id="password" class="card"><h2>Change password</h2>' +
        field(
          "password",
          "New password (12+ characters)",
          "",
          "password",
          "minlength=12 required",
        ) +
        submit("Save & sign out") +
        "</form>",
    );
    bind("#password", async (d) => {
      await api("password", d);
      login();
    });
  } else dashboard();
  await refresh();
}
function dashboard() {
  const u = home.user;
  view(
    (active === "home"
      ? '<div class="hero card"><div class="spread"><div><p>Workspace overview</p><h1>Welcome, ' +
        esc(u.name) +
        '</h1><span class="muted">Manage your infrastructure, sites and bot deployments.</span></div>' +
        btn("new", "＋ New bot", "primary") +
        '</div></div><div class="grid" id="overview"></div><div class="card"><div class="spread"><h2>' +
        (u.admin ? "Host activity" : "Bot activity") +
        '</h2><small>Live · 4s</small></div><div class="chart"><canvas id="graph"></canvas></div></div>'
      : title("My bots", btn("new", "＋ New bot", "primary"))) +
      '<div class="spread"><h2>Deployments</h2><input id="filter" placeholder="Find a bot" style="width:170px"></div><br><div class="grid" id="list"></div>',
  );
  if (active === "home" && u.admin) {
    const hub = document.createElement("div");
    hub.className = "grid";
    hub.innerHTML = [
      ["fleet", "Virtual machines", "Proxmox & AWS EC2"],
      [
        "sites",
        "Websites",
        home.bots.filter((x) => x.runtime === "site").length + " projects",
      ],
      ["vault", "Master backup", "Recovery points"],
    ]
      .map(
        ([k, t, d]) =>
          '<a class="card bot" href="#' +
          k +
          '"><div class="spread"><span class="avatar">' +
          svg(icons[k]) +
          '</span><span class="good">↗</span></div><br><h3>' +
          t +
          "</h3><small>" +
          d +
          "</small></a>",
      )
      .join("");
    $("#overview").before(hub);
  }
  $("#new").onclick = createBot;
  $("#filter").oninput = botList;
  botList();
  graph();
}
function botList() {
  $("#list").innerHTML =
    home.bots
      .filter((x) => x.runtime !== "site")
      .filter((x) =>
        x.name.toLowerCase().includes($("#filter").value.toLowerCase()),
      )
      .map(
        (x) =>
          '<a class="card bot" href="#bots/' +
          x.id +
          '/console"><div class="spread"><span class="avatar">' +
          svg(icons.bots) +
          "</span>" +
          status(x) +
          "</div><br><h2>" +
          esc(x.name) +
          "</h2><p>" +
          esc(x.template) +
          " · " +
          x.id.slice(0, 8) +
          '</p><div class="spread"><small>Memory</small><small>' +
          fmt(x.ram) +
          " / " +
          x.limit +
          " MB</small></div>" +
          bar(x.ram, x.limit) +
          '<br><div class="spread"><small>CPU ' +
          fmt(x.cpu) +
          '%</small><span class="good">Open →</span></div></a>',
      )
      .join("") ||
    '<div class="card empty"><h2>No deployments found</h2><p>Choose New bot to deploy your first runtime.</p></div>';
}
async function createBot() {
  const owners = home.user.admin
    ? (await api("admin")).users
        .filter((x) => !x.disabled)
        .map((x) => [x.id, x.name])
    : [];
  dialog(
    "New bot",
    field("name", "Bot name", "", "text", "required maxlength=48") +
      select(
        "template",
        "Runtime template",
        home.templates.filter((t) => t !== "Static site"),
      ) +
      (owners.length ? select("uid", "Owner", owners, home.user.id) : "") +
      '<div class="row">' +
      field("ram", "RAM · MB", 256, "number") +
      field("disk", "Disk · MB", 1024, "number") +
      field("cpu", "CPU · %", 100, "number") +
      "</div>",
    async (d) => {
      const x = await api("bots", d);
      location.hash = "bots/" + x.id + "/console";
    },
    "Create bot",
  );
}
function graph() {
  if (!$("#graph")) return;
  const labels = [
    "CPU %",
    "RAM %",
    ...(!b && home.user.admin ? ["Network MB/s"] : []),
  ];
  chart = new Chart($("#graph"), {
    type: "line",
    data: {
      labels: [],
      datasets: labels.map((label, i) => {
        const c = [brand.primary, brand.accent, "#fac980"][i];
        return {
          label,
          data: [],
          borderColor: c,
          backgroundColor: c + "19",
          fill: true,
          tension: 0.35,
          borderWidth: 2,
          pointRadius: 1.5,
        };
      }),
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: { legend: { labels: { color: "#b8b9cd", boxWidth: 12 } } },
      scales: {
        x: { display: false },
        y: {
          beginAtZero: true,
          suggestedMax: 100,
          grid: { color: "#ffffff0b" },
        },
      },
    },
  });
}
let pending = false;
async function refresh() {
  if (!home || pending) return;
  pending = true;
  try {
    const gen = serial,
      { bots, host: h } = await api("stats");
    if (gen !== serial || !home) return;
    for (const x of bots) {
      const target = home.bots.find((t) => t.id === x.id);
      if (target) Object.assign(target, x, { ramUsed: x.ram });
    }
    const ram = bots.reduce((n, x) => n + x.ram, 0),
      cpu = bots.reduce((n, x) => n + x.cpu, 0),
      disk = bots.reduce((n, x) => n + x.disk, 0);
    if ($("#overview"))
      $("#overview").innerHTML =
        card(
          "Running bots",
          bots.filter((x) => x.status === "Running").length +
            " <small>/ " +
            bots.length +
            "</small>",
        ) +
        card("CPU usage", fmt(h ? h.cpu : cpu) + "%") +
        card(
          "Memory",
          bytes(h ? h.ram : ram * 1048576),
          bar(h ? h.ram : ram, h ? h.total : home.user.ram),
        ) +
        card(
          "Disk used",
          bytes(h ? h.disk : disk * 1048576),
          bar(h ? h.disk : disk, h ? h.capacity : home.user.disk),
        );
    if ($("#list")) botList();
    if (b && $("#live")) {
      $("#state").innerHTML = status(b);
      $("#live").innerHTML = [
        "PID " + (b.pid || "—"),
        b.since ? time((Date.now() - b.since) / 1000) : "0s",
        "CPU " + fmt(b.cpu) + "%",
        "RAM " + fmt(b.ram) + " MB",
        "Disk " + fmt(b.disk) + " MB",
      ]
        .map((t) => '<span class="pill">' + t + "</span>")
        .join("");
    }
    if (chart) {
      const now = Date.now(),
        net = h ? h.rx + h.tx : 0,
        values = [
          b ? b.cpu : h ? h.cpu : cpu,
          b
            ? (100 * b.ram) / b.limit
            : h
              ? (100 * h.ram) / h.total
              : (100 * ram) / (home.user.ram || 1),
          previous
            ? ((net - previous.net) * 1000) / (now - previous.now) / 1048576
            : 0,
        ];
      previous = { now, net };
      chart.data.labels.push(new Date().toLocaleTimeString());
      chart.data.datasets.forEach((ds, i) => {
        ds.data.push(Math.max(0, values[i]));
        if (ds.data.length > 60) ds.data.shift();
      });
      if (chart.data.labels.length > 60) chart.data.labels.shift();
      chart.update();
    }
  } finally {
    pending = false;
  }
}
const route = (r, q, opts) => api("b/" + b.id + "/" + r, q, opts);
const file = (op, q = {}) => route("files", { op, ...q });
async function botPage(tab) {
  view(
    '<div class="spread"><div class="row"><h1>' +
      esc(b.name) +
      '</h1><div id="state">' +
      status(b) +
      '</div></div><div class="row">' +
      ["Start", "Restart", "Stop", "Kill"]
        .map((x, i) => btn(x, x, i === 0 ? "primary" : i === 3 ? "danger" : ""))
        .join("") +
      '</div></div><div class="row" id="live"></div><div class="tabs">' +
      ["Console", "Files", "Startup", "Environment", "Schedules", "Backups"]
        .map(
          (t) =>
            '<a href="#bots/' +
            b.id +
            "/" +
            t.toLowerCase() +
            '" class="' +
            (tab === t.toLowerCase() ? "selected" : "") +
            '">' +
            t +
            "</a>",
        )
        .join("") +
      '</div><div id="pane"></div>',
  );
  for (const action of ["Start", "Restart", "Stop", "Kill"])
    $("#" + action).onclick = async () => {
      await route("power", { action: action.toLowerCase() });
      toast(action + " requested");
      await refresh();
    };
  const pane = $("#pane");
  if (tab === "console") {
    pane.innerHTML =
      '<div class="card"><div class="spread"><div class="row">' +
      btn("logs", "Logs", "primary") +
      btn("shell", "Shell") +
      '</div><div class="row"><input id="find" placeholder="Search logs">' +
      btn("clear", "Clear") +
      '<a class="btn" href="/api/b/' +
      b.id +
      '/log">Download</a></div></div><div id="term"></div><form id="stdin" class="row"><input name="input" autocomplete="off" placeholder="Send input to the bot">' +
      submit("Send") +
      '</form></div><div class="card"><h2>Resource history</h2><div class="chart"><canvas id="graph"></canvas></div></div>';
    graph();
    terminal("logs");
    $("#logs").onclick = () => terminal("logs");
    $("#shell").onclick = () => terminal("shell");
    bind("#stdin", (d, f) => {
      socket.send(JSON.stringify({ input: d.input + "\n" }));
      f.reset();
    });
    return;
  }
  if (tab === "startup") {
    startup();
    return;
  }
  if (tab === "schedules") {
    tasks();
    return;
  }
  pane.innerHTML =
    '<div class="card"><p>Stop this bot to access its workspace safely.</p>' +
    btn("retry", "Refresh workspace") +
    "</div>";
  $("#retry").onclick = render;
  if (tab === "files") {
    folder = "";
    await browse();
  }
  if (tab === "environment") await environment();
  if (tab === "backups") await backups();
}
function terminal(mode) {
  socket?.close();
  term?.dispose();
  $("#term").innerHTML = "";
  $("#logs").className = mode === "logs" ? "primary" : "";
  $("#shell").className = mode === "shell" ? "primary" : "";
  $("#stdin").hidden = mode === "shell";
  const t = (term = new Terminal({
    convertEol: true,
    fontSize: 13,
    scrollback: 10000,
    cursorBlink: mode === "shell",
    theme: {
      background: "#090a10",
      foreground: "#dcddf2",
      cursor: brand.accent,
    },
  }));
  fit = new FitAddon.FitAddon();
  t.loadAddon(fit);
  const search = new SearchAddon.SearchAddon();
  t.loadAddon(search);
  t.open($("#term"));
  fit.fit();
  $("#clear").onclick = () => t.clear();
  $("#find").onkeydown = (ev) => {
    if (ev.key === "Enter") search.findNext(ev.target.value);
  };
  const ws = (socket = new WebSocket(
    (location.protocol === "https:" ? "wss://" : "ws://") +
      location.host +
      "/ws/" +
      b.id +
      "/" +
      mode,
  ));
  const send = (obj) => {
    if (ws.readyState === 1) ws.send(JSON.stringify(obj));
  };
  ws.onmessage = (ev) => t.write(ev.data);
  ws.onopen = () => {
    send({ cols: t.cols, rows: t.rows });
    if (mode === "shell") t.focus();
  };
  ws.onclose = () => {
    if (socket === ws)
      t.writeln("\r\n[Disconnected. Select the tab to reconnect.]");
  };
  t.onResize(send);
  t.onData((input) => {
    if (mode === "shell" || input === "\x03") send({ input });
  });
}
window.onresize = () => fit?.fit();
const config = () => ({
  ...b,
  ram: b.limit,
  disk: b.diskLimit,
  cpu: b.cpuLimit,
});
function startup() {
  $("#pane").innerHTML =
    '<form class="card" id="startup"><h2>Launch configuration</h2><p>Stop before saving. Install additional runtime versions on the host first. Docker uses the image default.</p>' +
    field("name", "Name", b.name) +
    field("command", "Startup command", b.command) +
    btn("entry", "Choose entry file") +
    select(
      "version",
      "Runtime version",
      b.runtime === "python"
        ? ["default", "3.10", "3.11", "3.12", "3.13", "3.14"]
        : ["default", "20", "22", "24"],
      b.version,
    ) +
    '<div class="row">' +
    field("ram", "RAM (MB)", b.limit, "number") +
    field("disk", "Disk (MB)", b.diskLimit, "number") +
    field("cpu", "Docker CPU (%)", b.cpuLimit, "number") +
    "</div>" +
    tick("auto", "Start with panel", b.auto) +
    tick("restart", "Restart after crash", b.restart) +
    tick("install", "Install dependencies at launch", b.install) +
    tick("warp", "Use WARP for proxy-aware native apps", b.warp) +
    submit("Save configuration") +
    '</form><div class="card"><h2>Remote import</h2><p>Runs inside an active bot. Use trusted public HTTPS sources.</p><form id="remote">' +
    field("url", "Source URL", "", "url") +
    field("name", "Target name") +
    tick("git", "Clone Git repository") +
    submit("Import") +
    '</form></div><div class="card">' +
    btn("remove", "Delete bot and backups", "danger") +
    "</div>";
  $("#entry").onclick = async () => {
    const names = (await file("list", { path: "" }))
      .filter((x) => !x.folder && !x.link)
      .map((x) => x.name);
    dialog("Entry file", select("entry", "File", names), (d) => {
      if (d.entry)
        $("#startup [name=command]").value =
          { node: "node", python: "python", bash: "bash" }[b.runtime] +
          " './" +
          d.entry.replaceAll("'", "'\\''") +
          "'";
    });
  };
  bind("#startup", async (d) => {
    await route("config", { ...config(), ...d });
    await render();
    toast("Configuration saved");
  });
  bind("#remote", async (d) => {
    await route("import", d);
    toast("Import started. Check console.");
  });
  $("#remove").onclick = async () => {
    if (confirm("Permanently delete this bot, files and backups?")) {
      await route("delete", {});
      location.hash = "bots";
    }
  };
}
function tasks() {
  $("#pane").innerHTML =
    '<div class="card"><h2>Scheduled tasks · UTC</h2><p>Backups stop the bot briefly. Commands run only while online. Stop before editing schedules.</p>' +
    b.tasks
      .map(
        (t, i) =>
          '<div class="spread"><code>' +
          esc(t.cron) +
          " · " +
          esc(t.action) +
          " " +
          esc(t.command) +
          "</code>" +
          btn("task" + i, "Remove", "danger") +
          "</div>",
      )
      .join("") +
    '<hr><form id="schedule">' +
    field("cron", "Cron expression", "0 4 * * *") +
    select("action", "Action", ["backup", "restart", "command"]) +
    field("command", "Shell command") +
    submit("Add task") +
    "</form></div>";
  const update = async (tasks) => {
    await route("config", { ...config(), tasks });
    await render();
  };
  b.tasks.forEach(
    (t, i) =>
      ($("#task" + i).onclick = () =>
        update(b.tasks.filter((x, j) => j !== i))),
  );
  bind("#schedule", (d) => update([...b.tasks, d]));
}
async function environment() {
  const { raw, vars } = await route("env");
  $("#pane").innerHTML =
    '<div class="card"><div class="spread"><h2>Environment variables</h2>' +
    btn("reveal", "Show values") +
    '</div><div id="pairs"></div>' +
    btn("pair", "＋ Variable") +
    " " +
    btn("savePairs", "Save variables", "primary") +
    '<p>Saving rows replaces comments and formatting. Raw mode preserves them.</p><details><summary>Raw .env</summary><textarea id="raw">' +
    esc(raw) +
    "</textarea>" +
    btn("saveRaw", "Save raw .env") +
    "</details></div>";
  const add = (key = "", value = "") => {
    const row = document.createElement("div");
    row.className = "row";
    row.innerHTML =
      field("key", "Key", key) +
      field("value", "Value", value, "password") +
      "<button>×</button>";
    row.querySelector("button").onclick = () => row.remove();
    $("#pairs").append(row);
  };
  Object.entries(vars).forEach(([k, v]) => add(k, v));
  $("#pair").onclick = () => add();
  $("#reveal").onclick = () => {
    for (const el of $$("[name=value]"))
      el.type = el.type === "password" ? "text" : "password";
  };
  const save = async (text) => {
    if (new Blob([text]).size > 65536) throw Error("Environment limit 64 KiB");
    await file("write", { path: ".env", text });
    await environment();
    toast("Environment saved");
  };
  $("#saveRaw").onclick = () => save($("#raw").value);
  $("#savePairs").onclick = () =>
    save(
      $$("#pairs .row")
        .map((row) => {
          const [k, v] = [...row.querySelectorAll("input")].map((x) => x.value);
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) throw Error("Invalid key");
          const sep = ["'", '"', "`"].find((c) => !v.includes(c));
          if (!sep) throw Error("Use raw mode for mixed quotes");
          return k + "=" + sep + v + sep;
        })
        .join("\n"),
    );
}
async function backups() {
  const list = await file("backups");
  $("#pane").innerHTML =
    '<div class="card"><div class="spread"><h2>Snapshots</h2>' +
    btn("backup", "＋ Create backup", "primary") +
    "</div><p>Includes secrets. Excludes .git, .venv and node_modules. Restore replaces the workspace.</p>" +
    list
      .reverse()
      .map(
        (n, i) =>
          '<hr><div class="spread">' +
          esc(new Date(Number(n.split(".")[0])).toLocaleString()) +
          '<div class="row"><a class="btn" href="/api/b/' +
          b.id +
          "/download?snapshot=1&path=" +
          encodeURIComponent(n) +
          '">Download</a>' +
          btn("restore" + i, "Restore") +
          btn("del" + i, "Delete", "danger") +
          "</div></div>",
      )
      .join("") +
    "</div>";
  $("#backup").onclick = async () => {
    await file("backup");
    await backups();
  };
  list.forEach((path, i) => {
    for (const [prefix, op] of [
      ["restore", "restore"],
      ["del", "removeBackup"],
    ])
      $("#" + prefix + i).onclick = async () => {
        if (
          confirm(
            op === "restore"
              ? "Replace all current files?"
              : "Delete snapshot?",
          )
        ) {
          await file(op, { path });
          await backups();
          toast("Done");
        }
      };
  });
}
let folder = "",
  uploading = false;
const join = (n) => (folder ? folder + "/" + n : n);
async function browse() {
  const list = (await file("list", { path: folder })).sort(
    (a, b) => b.folder - a.folder || a.name.localeCompare(b.name),
  );
  $("#pane").innerHTML =
    '<div class="card"><div class="spread"><h2>/ ' +
    esc(folder) +
    '</h2><div class="row">' +
    btn("up", "↑ Parent") +
    btn("newfile", "＋ File") +
    btn("mkdir", "＋ Folder") +
    '</div></div><div class="drop" id="drop"><p>Drop files or folders here · 20 MiB chunks</p><label class="btn">Upload files<input type="file" hidden multiple id="upload"></label> <label class="btn">Upload folder<input type="file" hidden multiple webkitdirectory id="directory"></label><div id="transfer"></div></div><div class="row">' +
    btn("zip", "Zip") +
    btn("tar", "Tar.gz") +
    btn("delete", "Delete selected", "danger") +
    '</div><div class="scroll"><table><thead><tr><th><input type="checkbox" id="all"></th><th>Name</th><th>Size</th><th>Mode</th><th>Actions</th></tr></thead><tbody>' +
    list
      .map(
        (x, i) =>
          '<tr><td><input type="checkbox" data-pick="' +
          i +
          '"></td><td>' +
          btn("open" + i, (x.folder ? "▸ " : "") + esc(x.name), "plain") +
          "</td><td>" +
          (x.folder ? "—" : bytes(x.bytes)) +
          "</td><td>" +
          x.mode +
          "</td><td>" +
          btn("move" + i, "Move / rename", "plain") +
          btn("copy" + i, "Copy", "plain") +
          (!x.folder
            ? '<a class="btn plain hover:underline" href="/api/b/' +
              b.id +
              "/download?path=" +
              encodeURIComponent(join(x.name)) +
              '">Download</a>'
            : "") +
          (/\.(zip|tgz|tar|tar\.(gz|bz2|xz)|rar|7z)$/i.test(x.name)
            ? btn("extract" + i, "Extract", "plain")
            : "") +
          "</td></tr>",
      )
      .join("") +
    "</tbody></table></div></div>";
  const change = async (op, q) => {
    await file(op, q);
    await browse();
    toast("Done");
  };
  $("#up").onclick = () => {
    folder = folder.split("/").slice(0, -1).join("/");
    return browse();
  };
  $("#mkdir").onclick = () =>
    dialog("New folder", field("name", "Folder name"), (d) =>
      change("mkdir", { path: join(d.name) }),
    );
  $("#newfile").onclick = () => {
    const n = prompt("File name");
    if (n && !list.some((x) => x.name === n) && !n.includes("/"))
      edit(join(n), "");
  };
  $("#all").onchange = (ev) =>
    $$("[data-pick]").forEach((x) => (x.checked = ev.target.checked));
  const selected = () => {
    const names = $$("[data-pick]:checked").map((el) =>
      join(list[el.dataset.pick].name),
    );
    if (!names.length) throw Error("Select files first");
    return names;
  };
  $("#delete").onclick = async () => {
    const paths = selected();
    if (confirm("Delete " + paths.length + " items?"))
      await change("delete", { paths });
  };
  for (const [k, ext] of [
    ["zip", ".zip"],
    ["tar", ".tar.gz"],
  ])
    $("#" + k).onclick = async () => {
      const paths = selected();
      dialog(
        "Compress",
        field("to", "Destination", join("archive" + ext)),
        (d) => change("compress", { paths, to: d.to }),
      );
    };
  list.forEach((x, i) => {
    const path = join(x.name);
    $("#open" + i).onclick = async () => {
      if (x.folder) {
        folder = path;
        return browse();
      }
      edit(path, (await file("read", { path })).text);
    };
    for (const op of ["move", "copy", "extract"]) {
      const button = $("#" + op + i);
      if (button)
        button.onclick = () =>
          dialog(
            op,
            field(
              "to",
              op === "extract"
                ? "Destination (leave current path to extract here)"
                : "Workspace-relative destination",
              op === "extract" ? folder : path,
            ),
            (d) => change(op, { path, to: d.to }),
          );
    }
  });
  for (const id of ["upload", "directory"])
    $("#" + id).onchange = (ev) =>
      transfer(
        [...ev.target.files].map((f) => [f, f.webkitRelativePath || f.name]),
      );
  $("#drop").ondragover = (ev) => ev.preventDefault();
  $("#drop").ondrop = async (ev) => {
    ev.preventDefault();
    const queue = [];
    async function walk(entry, prefix = "") {
      if (entry.isFile) {
        queue.push([
          await new Promise((ok, no) => entry.file(ok, no)),
          prefix + entry.name,
        ]);
        return;
      }
      const reader = entry.createReader();
      while (true) {
        const entries = await new Promise((ok, no) =>
          reader.readEntries(ok, no),
        );
        if (!entries.length) break;
        for (const child of entries)
          await walk(child, prefix + entry.name + "/");
      }
    }
    const entries = [...ev.dataTransfer.items]
      .map((it) => it.webkitGetAsEntry?.())
      .filter(Boolean);
    if (entries.length) for (const entry of entries) await walk(entry);
    else for (const f of ev.dataTransfer.files) queue.push([f, f.name]);
    await transfer(queue);
  };
}
function edit(path, text) {
  let editor;
  const save = async () => {
    await file("write", { path, text: editor.getValue() });
    toast("Saved");
  };
  dialog(
    path,
    '<textarea id="editor"></textarea>',
    async () => {
      await save();
      await browse();
    },
    "Save · Ctrl+S",
    true,
  );
  const mode =
    {
      js: "javascript",
      ts: "text/typescript",
      py: "python",
      json: "application/json",
      env: "shell",
      yml: "yaml",
      yaml: "yaml",
      sh: "shell",
      html: "htmlmixed",
      css: "css",
      md: "markdown",
    }[path.split(".").pop()] || "text/plain";
  editor = CodeMirror.fromTextArea($("#editor"), {
    mode,
    theme: "material-darker",
    lineNumbers: true,
    lineWrapping: true,
    extraKeys: { "Ctrl-S": save, "Cmd-S": save },
  });
  editor.setValue(text);
  editor.focus();
}
async function transfer(queue) {
  if (uploading) throw Error("Another upload is active");
  const box = $("#transfer"),
    base = "b/" + b.id + "/upload?",
    prefix = folder;
  box.innerHTML =
    '<p id="speed"></p><progress max="100"></progress><br>' +
    btn("pause", "Pause") +
    btn("cancel", "Cancel");
  let paused = false,
    cancel = false,
    current;
  const controller = new AbortController();
  $("#pause").onclick = (ev) => {
    paused = !paused;
    ev.target.textContent = paused ? "Resume" : "Pause";
  };
  $("#cancel").onclick = () => {
    cancel = true;
    controller.abort();
  };
  uploading = true;
  try {
    for (const [f, name] of queue) {
      current =
        base +
        new URLSearchParams({
          path: prefix ? prefix + "/" + name : name,
          total: f.size,
          modified: f.lastModified,
        });
      let { offset } = await api(current),
        initial = offset,
        start = performance.now();
      do {
        while (paused && !cancel) await new Promise((r) => setTimeout(r, 150));
        if (cancel) throw Error("Cancelled");
        const piece = f.slice(offset, offset + 20 * 1048576);
        const result = await new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open("PUT", "/api/" + current + "&offset=" + offset);
          xhr.setRequestHeader("X-Panel", "1");
          xhr.setRequestHeader("Content-Type", "application/octet-stream");
          xhr.responseType = "json";
          const abort = () => xhr.abort();
          controller.signal.addEventListener("abort", abort, { once: true });
          xhr.onloadend = () =>
            controller.signal.removeEventListener("abort", abort);
          xhr.onabort = xhr.onerror = () => reject(Error("Upload interrupted"));
          xhr.onload = () =>
            xhr.status === 200
              ? resolve(xhr.response)
              : reject(Error(xhr.response?.error || "Upload failed"));
          xhr.upload.onprogress = (ev) => {
            const done = offset + ev.loaded,
              speed =
                ((done - initial) * 1000) /
                Math.max(1, performance.now() - start),
              pct = (done * 100) / (f.size || 1);
            box.querySelector("progress").value = pct;
            box.querySelector("p").textContent =
              name +
              " · " +
              fmt(pct) +
              "% · " +
              fmt(speed / 1048576) +
              " MB/s · " +
              Math.ceil((f.size - done) / (speed || 1)) +
              "s remaining";
          };
          xhr.send(piece);
        });
        offset = result.offset;
        const seconds = (performance.now() - start) / 1000,
          speed = (offset - initial) / (seconds || 1),
          pct = f.size ? (offset * 100) / f.size : 100;
        box.querySelector("progress").value = pct;
        box.querySelector("p").textContent =
          name +
          " · " +
          fmt(pct) +
          "% · " +
          fmt(speed / 1048576) +
          " MB/s · " +
          Math.ceil((f.size - offset) / (speed || 1)) +
          "s remaining";
      } while (offset < f.size);
    }
    toast("Upload complete");
    if (box.isConnected) await browse();
  } catch (err) {
    if (cancel) {
      await new Promise((r) => setTimeout(r, 400));
      if (current) await api(current, undefined, { method: "DELETE" });
      toast("Upload cancelled");
    } else toast(err.message + " · Reselect the same file to resume.");
    box.innerHTML = "";
  } finally {
    uploading = false;
  }
}
const quotaFields = (x) =>
  '<div class="row">' +
  field("bots", "Bot slots", x.bots, "number") +
  field("ram", "RAM · MB", x.ram, "number") +
  field("disk", "Disk · MB", x.disk, "number") +
  "</div>";
async function admin() {
  const { users, audit, host: h } = await api("admin");
  view(
    title("Administration", btn("adduser", "＋ New user", "primary")) +
      '<div class="grid">' +
      card("Host uptime", time(h.uptime)) +
      card("Load · 1 / 5 / 15 min", h.load.map(fmt).join(" / ")) +
      card(
        "Storage",
        bytes(h.disk) + " <small>/ " + bytes(h.capacity) + "</small>",
      ) +
      '</div><div class="card scroll"><h2>Accounts</h2><table><tr><th>User</th><th>Slots</th><th>RAM</th><th>Disk</th><th>Access</th><th></th></tr>' +
      users
        .map(
          (x) =>
            "<tr><td>" +
            esc(x.name) +
            "</td><td>" +
            x.bots +
            "</td><td>" +
            x.ram +
            " MB</td><td>" +
            x.disk +
            " MB</td><td>" +
            (x.disabled ? "Suspended" : x.admin ? "Admin" : "Active") +
            "</td><td>" +
            (x.admin ? "" : btn("u" + x.id, "Edit")) +
            "</td></tr>",
        )
        .join("") +
      '</table></div><div class="card scroll"><h2>Recent activity</h2><table>' +
      audit
        .map(
          (x) =>
            "<tr><td>" +
            new Date(x.time).toLocaleString() +
            "</td><td>" +
            esc(x.actor) +
            "</td><td>" +
            esc(x.action) +
            "</td><td>" +
            esc(x.target) +
            "</td></tr>",
        )
        .join("") +
      "</table></div>",
  );
  const save = async (q) => {
    await api("admin/users", q);
    await admin();
  };
  $("#adduser").onclick = () =>
    dialog(
      "Create user",
      field("name", "Username") +
        field("password", "Password (12+ characters)", "", "password"),
      save,
    );
  for (const x of users)
    if (!x.admin)
      $("#u" + x.id).onclick = () =>
        dialog(
          x.name,
          quotaFields(x) +
            tick("disabled", "Suspend account and stop bots", x.disabled),
          (d) => save({ ...d, id: x.id }),
        );
}
function branding() {
  const s = brand;
  view(
    title("Appearance") +
      '<form id="theme"><div class="two"><div class="card"><h2>Identity</h2>' +
      field("name", "Panel name", s.name) +
      ["logo", "favicon", "background"]
        .map(
          (k) =>
            field(k, k + " URL", s[k]) +
            '<input type="file" data-image="' +
            k +
            '" accept="image/png,image/webp,image/jpeg,image/gif">',
        )
        .join("") +
      field("support", "Support URL", s.support) +
      field("banner", "Announcement", s.banner) +
      field("footer", "Footer", s.footer) +
      '</div><div><div class="card"><h2>Theme</h2><div class="row">' +
      field("primary", "Primary", s.primary, "color") +
      field("accent", "Accent", s.accent, "color") +
      '</div><div class="row">' +
      field("canvas", "Canvas", s.canvas, "color") +
      field("surface", "Card surface", s.surface, "color") +
      "</div>" +
      field(
        "shade",
        "Wallpaper darkness",
        s.shade,
        "range",
        'min="0" max="95"',
      ) +
      "<div>" +
      '</div><div class="row">' +
      btn("graphite", "Graphite") +
      btn("violet", "Violet") +
      btn("ocean", "Ocean") +
      btn("rose", "Rose") +
      '</div></div><div class="card"><h2>Registration</h2>' +
      tick("signup", "Allow public registration", s.signup) +
      quotaFields(s) +
      "</div>" +
      submit("Publish changes") +
      "</div></div></form>",
  );
  const f = $("#theme");
  f.oninput = () => theme(formData(f));
  for (const [key, p, a] of [
    ["graphite", "#63666d", "#d6dadf"],
    ["violet", "#9366ff", "#49e7bc"],
    ["ocean", "#2979fd", "#73e7ff"],
    ["rose", "#df487a", "#ffbc7a"],
  ])
    $("#" + key).onclick = () => {
      if (key === "graphite") {
        f.elements.canvas.value = "#09090b";
        f.elements.surface.value = "#19191c";
        f.elements.shade.value = 65;
      }
      f.elements.primary.value = p;
      f.elements.accent.value = a;
      f.oninput();
    };
  for (const input of $$("[data-image]"))
    input.onchange = async () => {
      const img = input.files[0];
      if (!img) return;
      if (img.size > 800000) throw Error("Choose an image below 800 KB");
      const reader = new FileReader();
      reader.onload = () => {
        f.elements[input.dataset.image].value = reader.result;
        f.oninput();
      };
      reader.readAsDataURL(img);
    };
  bind("#theme", async (d) => {
    await api("admin/settings", d);
    await render();
    toast("Appearance published");
  });
}
async function networking() {
  const n = await api("admin/network");
  view(
    title("Networking") +
      '<div class="two"><form id="tunnel" class="card"><h2>Cloudflare Tunnel · ' +
      esc(n.tunnel) +
      "</h2><p>Point your public hostname to http://127.0.0.1:8080.</p>" +
      field(
        "token",
        "Token or tunnel command",
        "",
        "password",
        "autocomplete=off",
      ) +
      btn("showToken", "Show pasted token") +
      '<div class="row">' +
      submit("Connect") +
      btn("restart", "Restart") +
      btn("disable", "Disconnect", "danger") +
      '</div></form><div class="card"><h2>WARP · ' +
      esc(n.warp) +
      '</h2><p>HTTP 127.0.0.1:10808<br>SOCKS5 127.0.0.1:10809</p><a href="https://www.cloudflare.com/application/terms/" target="_blank" rel="noopener">Cloudflare terms ↗</a><hr>' +
      btn("warp", n.warp === "Running" ? "Disable WARP" : "Enable WARP") +
      '</div></div><div class="card"><div class="spread"><h2>Connection logs</h2>' +
      btn("refresh", "Refresh") +
      "</div><pre>" +
      esc(n.log || "No connection events yet.") +
      "</pre></div>",
  );
  const send = async (d) => {
    await api("admin/network", d);
    await networking();
  };
  $("#showToken").onclick = () => {
    const t = $("#tunnel [name=token]");
    t.type = t.type === "text" ? "password" : "text";
    $("#showToken").textContent =
      t.type === "text" ? "Hide token" : "Show pasted token";
  };
  bind("#tunnel", (d) => send({ ...d, action: "save" }));
  $("#restart").onclick = () => send({ action: "restart" });
  $("#disable").onclick = () => {
    if (confirm("Disconnect this tunnel? Remote access may be lost."))
      return send({ action: "disable" });
  };
  $("#refresh").onclick = networking;
  $("#warp").onclick = () => {
    const enabled = n.warp !== "Running";
    if (
      !enabled ||
      confirm("Accept Cloudflare WARP terms and provision a local proxy?")
    )
      return send({ action: "warp", enabled, accept: true });
  };
}
setInterval(async () => {
  if (home?.user.admin && active === "network" && $("#tunnel")) {
    const n = await api("admin/network");
    if (active === "network" && $("#tunnel")) {
      $("#tunnel h2").textContent = "Cloudflare Tunnel · " + n.tunnel;
      $("section pre").textContent = n.log || "No connection events yet.";
    }
  }
}, 6000);
window.onhashchange = render;
setInterval(refresh, 4000);
render();
