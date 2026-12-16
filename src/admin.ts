// Admin API under /admin/api, and an optional page at /admin that uses it.
// Off unless ADMIN_PASSWORD is set. Any other UI can call the same API with `Authorization: Bearer <ADMIN_PASSWORD>`.

import { bearer, newKey, sha256Hex, thisMonth, total, type App, type Store } from "./apps.ts";
import { json } from "./gate.ts";

export interface AdminConfig {
  password?: string;
  store: Store | null;
  /** "off" hides the /admin page and keeps the API. */
  ui?: string;
}

const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

async function sameSecret(given: string | null, expected: string): Promise<boolean> {
  if (!given) return false;
  const [a, b] = await Promise.all([sha256Hex(given), sha256Hex(expected)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const limitOf = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : null);

async function body(request: Request): Promise<Record<string, unknown>> {
  try {
    const b = await request.json();
    return b && typeof b === "object" ? (b as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

const view = async (store: Store, app: App, month: string) => ({
  name: app.name,
  active: app.active,
  monthlyLimit: app.monthlyLimit,
  createdAt: app.createdAt,
  used: total(await store.usage(app.name, month)),
});

export async function adminPage(config: AdminConfig): Promise<Response> {
  if (!config.password || config.ui === "off") return json(404, { error: "not_found" });
  return new Response(ADMIN_HTML, { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } });
}

export async function adminApi(request: Request, config: AdminConfig, now = new Date()): Promise<Response> {
  if (!config.password) return json(404, { error: "not_found" });
  if (!(await sameSecret(bearer(request.headers.get("authorization")), config.password))) return json(401, { error: "unauthorized" }, { "www-authenticate": "Bearer" });
  const store = config.store;
  if (!store) return json(503, { error: "store_not_configured", message: "Connect Upstash Redis (Vercel) or bind D1 as DB (Cloudflare)." });

  const parts = new URL(request.url).pathname.replace(/^\/admin\/api\/?/, "").split("/").filter(Boolean).map(decodeURIComponent);
  const method = request.method;
  const month = thisMonth(now);

  if (parts[0] !== "apps" || parts.length > 3) return json(404, { error: "not_found" });

  if (parts.length === 1) {
    if (method === "GET") return json(200, { month, apps: await Promise.all((await store.list()).map((a) => view(store, a, month))) });
    if (method === "POST") {
      const b = await body(request);
      const name = String(b.name ?? "");
      const monthlyLimit = b.monthlyLimit === undefined ? 0 : limitOf(b.monthlyLimit);
      if (!NAME.test(name)) return json(400, { error: "invalid_name", message: "Lowercase letters, digits and dashes, up to 40." });
      if (monthlyLimit === null) return json(400, { error: "invalid_limit", message: "A whole number, 0 for no cap." });
      if (await store.get(name)) return json(409, { error: "exists" });
      const key = newKey();
      const app: App = { name, keyHash: await sha256Hex(key), active: true, monthlyLimit, createdAt: now.toISOString() };
      await store.put(app);
      return json(201, { app: await view(store, app, month), key });
    }
    return json(405, { error: "method_not_allowed" }, { allow: "GET, POST" });
  }

  const app = await store.get(parts[1]);
  if (!app) return json(404, { error: "not_found" });

  if (parts.length === 2) {
    if (method === "GET") return json(200, { app: await view(store, app, month) });
    if (method === "PATCH") {
      const b = await body(request);
      if (b.active !== undefined) {
        if (typeof b.active !== "boolean") return json(400, { error: "invalid_active" });
        app.active = b.active;
      }
      if (b.monthlyLimit !== undefined) {
        const l = limitOf(b.monthlyLimit);
        if (l === null) return json(400, { error: "invalid_limit", message: "A whole number, 0 for no cap." });
        app.monthlyLimit = l;
      }
      await store.put(app);
      return json(200, { app: await view(store, app, month) });
    }
    if (method === "DELETE") {
      await store.remove(app.name);
      return new Response(null, { status: 204 });
    }
    return json(405, { error: "method_not_allowed" }, { allow: "GET, PATCH, DELETE" });
  }

  if (parts[2] === "key" && method === "POST") {
    const previous = app.keyHash;
    const key = newKey();
    app.keyHash = await sha256Hex(key);
    await store.put(app, previous);
    return json(200, { app: await view(store, app, month), key });
  }
  if (parts[2] === "usage" && method === "GET") {
    const m = new URL(request.url).searchParams.get("month") ?? month;
    if (!/^\d{4}-\d{2}$/.test(m)) return json(400, { error: "invalid_month", message: "YYYY-MM" });
    const days = await store.usage(app.name, m);
    return json(200, { name: app.name, month: m, total: total(days), days });
  }
  return json(404, { error: "not_found" });
}

const ADMIN_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<title>PDFlare admin</title>
<style>
  :root { color-scheme: light dark; --b: #8884; --a: #e8590c; }
  * { box-sizing: border-box; }
  body { font: 15px/1.45 system-ui, sans-serif; margin: 0 auto; max-width: 760px; padding: 16px; }
  h1 { font-size: 20px; margin: 0 0 12px; }
  input, button { font: inherit; padding: 8px 10px; border: 1px solid var(--b); border-radius: 8px; background: transparent; color: inherit; }
  button { cursor: pointer; }
  button.main { background: var(--a); border-color: var(--a); color: #fff; }
  form, .row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .card { border: 1px solid var(--b); border-radius: 12px; padding: 12px; margin: 10px 0; }
  .name { font-weight: 600; flex: 1 1 140px; }
  .muted { opacity: .7; font-size: 13px; }
  .off { opacity: .55; }
  .key { font-family: ui-monospace, monospace; word-break: break-all; background: #8882; padding: 8px; border-radius: 8px; }
  .days { font-size: 13px; margin-top: 8px; }
  input[type=number] { width: 110px; }
  #msg { min-height: 1.4em; }
</style>
</head>
<body>
<h1>PDFlare admin</h1>
<section id="login">
  <form id="loginForm"><input id="pw" type="password" placeholder="Admin password" autocomplete="current-password" required /><button class="main">Sign in</button></form>
</section>
<section id="app" hidden>
  <div class="card">
    <form id="addForm">
      <input id="newName" placeholder="App name, e.g. virtualcfo" required pattern="[a-z0-9][a-z0-9-]{0,39}" />
      <input id="newLimit" type="number" min="0" step="1" placeholder="Monthly cap (0 = none)" />
      <button class="main">Add app</button>
    </form>
    <div id="newKey" hidden></div>
  </div>
  <p id="msg" class="muted"></p>
  <div id="list"></div>
  <p><button id="signOut">Sign out</button></p>
</section>
<script>
const $ = (id) => document.getElementById(id);
let pw = sessionStorage.getItem("pdflare-admin") || "";
async function api(path, method = "GET", body) {
  const res = await fetch("/admin/api/" + path, { method, headers: { authorization: "Bearer " + pw, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  if (res.status === 401) { signOut(); throw new Error("Wrong password"); }
  const data = res.status === 204 ? {} : await res.json();
  if (!res.ok) throw new Error(data.message || data.error || res.status);
  return data;
}
function say(t) { $("msg").textContent = t; }
function showKey(name, key) {
  const box = $("newKey");
  box.hidden = false;
  box.innerHTML = "";
  const p = document.createElement("p"); p.textContent = "Key for " + name + ". Copy it now, it is shown only once:";
  const k = document.createElement("div"); k.className = "key"; k.textContent = key;
  const c = document.createElement("button"); c.textContent = "Copy key"; c.onclick = () => navigator.clipboard.writeText(key).then(() => (c.textContent = "Copied"));
  box.append(p, k, c);
}
function el(tag, props = {}, ...kids) { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; }
async function load() {
  const { month, apps } = await api("apps");
  const list = $("list"); list.innerHTML = "";
  if (!apps.length) list.append(el("p", { className: "muted", textContent: "No apps yet." }));
  for (const a of apps) {
    const limit = el("input", { type: "number", min: 0, step: 1, value: a.monthlyLimit });
    const days = el("div", { className: "days", hidden: true });
    const act = (label, fn) => el("button", { textContent: label, onclick: () => fn().then(load).catch((e) => say(e.message)) });
    const card = el("div", { className: "card" + (a.active ? "" : " off") },
      el("div", { className: "row" },
        el("span", { className: "name", textContent: a.name + (a.active ? "" : " (paused)") }),
        el("span", { className: "muted", textContent: a.used + (a.monthlyLimit ? " / " + a.monthlyLimit : "") + " renders in " + month })),
      el("div", { className: "row" },
        el("span", { className: "muted", textContent: "Cap" }), limit,
        act("Save cap", () => api("apps/" + a.name, "PATCH", { monthlyLimit: Number(limit.value || 0) })),
        act(a.active ? "Pause" : "Resume", () => api("apps/" + a.name, "PATCH", { active: !a.active })),
        el("button", { textContent: "New key", onclick: () => confirm("Replace the key for " + a.name + "? The old key stops working.") && api("apps/" + a.name + "/key", "POST").then((r) => { showKey(a.name, r.key); load(); }).catch((e) => say(e.message)) }),
        el("button", { textContent: "Usage", onclick: async () => { if (!days.hidden) return (days.hidden = true); const u = await api("apps/" + a.name + "/usage"); days.textContent = Object.keys(u.days).sort().map((d) => d.slice(8) + ": " + u.days[d]).join("  ·  ") || "No renders this month."; days.hidden = false; } }),
        el("button", { textContent: "Delete", onclick: () => confirm("Delete " + a.name + " and its usage? Its key stops working.") && api("apps/" + a.name, "DELETE").then(load).catch((e) => say(e.message)) })),
      days);
    list.append(card);
  }
}
function signOut() { pw = ""; sessionStorage.removeItem("pdflare-admin"); $("app").hidden = true; $("login").hidden = false; }
async function start() {
  try { await load(); $("login").hidden = true; $("app").hidden = false; say(""); } catch (e) { say(e.message); }
}
$("loginForm").onsubmit = (e) => { e.preventDefault(); pw = $("pw").value; sessionStorage.setItem("pdflare-admin", pw); start(); };
$("addForm").onsubmit = (e) => {
  e.preventDefault();
  api("apps", "POST", { name: $("newName").value.trim(), monthlyLimit: Number($("newLimit").value || 0) })
    .then((r) => { showKey(r.app.name, r.key); $("addForm").reset(); return load(); })
    .catch((e) => say(e.message));
};
$("signOut").onclick = signOut;
if (pw) start();
</script>
</body>
</html>`;
