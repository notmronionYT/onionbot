Object.assign(icons, {
  fleet: "M3 3h18v7H3z M3 14h18v7H3z M6 6h2 M6 17h2",
  sites: "M12 2a10 10 0 1 0 .01 0M2 12h20M12 2Q4 12 12 22Q20 12 12 2",
  vault: "M3 4h18v16H3z M12 8a4 4 0 1 0 .01 0 M18 10v4",
});
function sitesPage() {
  const sites = home.bots.filter((x) => x.runtime === "site");
  view(
    title("Websites", btn("newsite", "＋ New website", "primary")) +
      '<p>Upload a static build, edit the draft and publish to your domain.</p><div class="grid">' +
      sites
        .map(
          (x) =>
            '<a class="card bot" href="#sites/' +
            x.id +
            '/publish">' +
            svg(icons.sites) +
            "<h2>" +
            esc(x.name) +
            "</h2><p>" +
            fmt(x.disk) +
            ' MB used</p><span class="good">Manage site →</span></a>',
        )
        .join("") +
      "</div>",
  );
  $("#newsite").onclick = () =>
    dialog(
      "New website",
      field("name", "Project name", "", "text", "required") +
        field("disk", "Draft quota · MB", 1024, "number"),
      async (d) => {
        const x = await api("bots", {
          ...d,
          template: "Static site",
          cpu: 10,
          ram: 64,
        });
        location.hash = "sites/" + x.id + "/files";
      },
      "Create website",
    );
}
async function sitePage(tab) {
  const id = b.id,
    endpoint = "admin/sites/" + id;
  view(
    title(b.name, '<a href="#sites">All websites ↗</a>') +
      '<div class="tabs">' +
      ["publish", "files", "backups"]
        .map(
          (t) =>
            '<a class="' +
            (tab === t ? "selected" : "") +
            '" href="#sites/' +
            id +
            "/" +
            t +
            '">' +
            t.toUpperCase() +
            "</a>",
        )
        .join("") +
      '</div><div id="pane"></div>',
  );
  if (tab === "files") {
    folder = "";
    return browse();
  }
  if (tab === "backups") return backups();
  const s = await api(endpoint);
  $("#pane").innerHTML =
    '<form class="card" id="publish"><h2>' +
    (s.domain ? esc(s.domain) : "Draft website") +
    "</h2><p>Route this hostname through Cloudflare or an HTTPS reverse proxy to 127.0.0.1:8081. Preserve the Host header. Use a different hostname from the dashboard.</p>" +
    field(
      "domain",
      "Custom domain",
      s.domain || "",
      "text",
      'required placeholder="www.example.org"',
    ) +
    "<p>Publishing exposes the draft files publicly. Keep secrets out of this workspace.</p>" +
    submit("Publish draft") +
    " " +
    btn("offline", "Unpublish") +
    '</form><div class="card"><h2>Release history</h2>' +
    s.versions
      .map(
        (v, i) =>
          '<div class="spread"><span>' +
          new Date(Number(v)).toLocaleString() +
          "</span>" +
          (v === s.version
            ? '<span class="good">Live</span>'
            : btn("roll" + i, "Roll back")) +
          "</div><hr>",
      )
      .join("") +
    "</div>" +
    btn("destroy", "Delete website", "danger");
  const deploy = async (action, version) => {
    const domain = $("#publish input").value;
    if (domain.toLowerCase() === location.hostname && action !== "unpublish")
      throw Error("Use a separate site domain");
    await api(endpoint, { action, domain, version });
    await render();
  };
  bind("#publish", () => deploy("publish"));
  $("#offline").onclick = () => deploy("unpublish");
  s.versions.forEach((v, i) => {
    if ($("#roll" + i)) $("#roll" + i).onclick = () => deploy("rollback", v);
  });
  $("#destroy").onclick = async () => {
    if (confirm("Delete site, releases and local backups?")) {
      await route("delete", {});
      location.hash = "sites";
    }
  };
}
async function fleetPage() {
  view(title("Virtual machines") + "<p>Loading providers…</p>");
  const { providers } = await api("admin/cloud");
  if (active !== "fleet") return;
  const items = providers.flatMap((p) => p.items.map((x) => ({ ...x, p })));
  view(
    title("Virtual machines", btn("reload", "Refresh")) +
      '<div class="grid">' +
      card("Providers", providers.length) +
      card("Instances", items.length) +
      card("Running", items.filter((x) => x.state === "running").length) +
      "</div>" +
      (!providers.length
        ? '<div class="card"><h2>Connect a provider</h2><p>Add your Proxmox API token or AWS profile to onion-vm.json on the panel host. Keep credentials outside the public web directory.</p><a class="good" href="https://github.com/notmronionYT/onionbot/tree/onion-vm#providers">Setup guide ↗</a></div>'
        : "") +
      providers
        .filter((p) => p.error)
        .map(
          (p) =>
            '<p class="notice">' +
            esc(p.name) +
            " unavailable. Check credentials, network and TLS.</p>",
        )
        .join("") +
      items
        .map(
          (x, i) =>
            '<div class="card"><div class="spread"><h2>' +
            esc(x.name) +
            '</h2><span class="pill">' +
            esc(x.state) +
            "</span></div><p>" +
            esc([x.p.name, x.id, x.detail].join(" · ")) +
            '</p><div class="row">' +
            ["start", "shutdown", "reboot", "backup"]
              .map((a) => btn(a + i, a.toUpperCase()))
              .join("") +
            "</div></div>",
        )
        .join(""),
  );
  $("#reload").onclick = fleetPage;
  items.forEach((x, i) =>
    ["start", "shutdown", "reboot", "backup"].forEach(
      (action) =>
        ($("#" + action + i).onclick = async () => {
          if (
            !confirm(
              action.toUpperCase() +
                " " +
                x.name +
                "? Backups can cause downtime and incur charges.",
            )
          )
            return;
          const r = await api("admin/cloud", {
            provider: x.p.index,
            id: x.id,
            action,
          });
          toast(r.result);
          await fleetPage();
        }),
    ),
  );
}
async function vaultPage() {
  const s = await api("admin/cloud");
  if (active !== "vault") return;
  view(
    title("Master backup", btn("refreshVault", "Refresh")) +
      '<div class="card hero"><h2>' +
      (s.busy
        ? "Working…"
        : s.vault
          ? "Encrypted repository configured"
          : "No repository configured") +
      "</h2><p>Panel database, bot workspaces, website drafts, releases and local backups. VM disks require separate provider backups.</p><p>" +
      esc(
        s.last
          ? s.last.result + " · " + new Date(s.last.at).toLocaleString()
          : "No recorded snapshot",
      ) +
      " · " +
      (Number(s.minutes) >= 5
        ? "Every " + Number(s.minutes) + " min"
        : "Manual") +
      "</p>" +
      (s.vault
        ? btn("backupNow", "Back up now", "primary") +
          "<p>" +
          (s.keepLast
            ? "Keep last " + Number(s.keepLast) + " recovery points per host"
            : "Automatic cleanup off") +
          "</p>"
        : '<a href="https://github.com/notmronionYT/onionbot/tree/onion-vm#recovery" class="good"><code>onion-vm drive</code> · Connect Google Drive ↗</a>') +
      '</div><div id="points"></div>',
  );
  $("#refreshVault").onclick = vaultPage;
  if (!s.vault || s.busy) return;
  const call = (mode, id) => api("admin/vault", { mode, id });
  $("#backupNow").onclick = async () => {
    toast("Backup started");
    await call("backup");
    await vaultPage();
  };
  const points = await call("list");
  if (!$("#points")) return;
  $("#points").innerHTML = points
    .map(
      (x, i) =>
        '<div class="card spread"><div>' +
        esc(x.kind + " · " + x.host) +
        " · " +
        new Date(x.time).toLocaleString() +
        " · " +
        esc(x.id.slice(0, 12)) +
        "</div>" +
        btn("restorePoint" + i, "Restore a copy") +
        "</div>",
    )
    .join("");
  points.forEach(
    (x, i) =>
      ($("#restorePoint" + i).onclick = async () => {
        if (
          confirm(
            "Restore a verified copy into a new folder? Allow enough disk space.",
          )
        ) {
          const r = await call("restore", x.id);
          if (x.kind === "VPS files") {
            alert(
              "Verified VPS files restored separately in " +
                r.target +
                ". Review permissions and copy to the correct service directories.",
            );
            return;
          }
          alert(
            "Verified copy in " +
              r.target +
              "\nOn the replacement VPS run: onion-vm activate " +
              r.target.split("/").pop(),
          );
        }
      }),
  );
}
