// Admin API under /admin/api, and an optional page at /admin that uses it.
// Off unless ADMIN_PASSWORD is set. Any other UI can call the same API with `Authorization: Bearer <ADMIN_PASSWORD>`.

import { LIMITS } from "../container/protocol.ts";
import { bearer, newKey, sha256Hex, thisMonth, total, type App, type Store } from "./apps.ts";
import { json } from "./gate.ts";
import { MARK, page } from "./site.ts";

export interface AdminConfig {
  password?: string;
  store: Store | null;
  /** "off" hides the /admin page and keeps the API. */
  ui?: string;
}

const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const FONT_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}\.(ttf|otf|ttc|woff2?)$/i;
/** Bytes of one uploaded font: under D1's 2 MB row limit. WOFF2 keeps most fonts well below it. */
export const FONT_UPLOAD = 1_900_000;
/** TTF, true, OTTO, ttcf, wOFF, wOF2 */
const FONT_MAGIC = new Set([0x00010000, 0x74727565, 0x4f54544f, 0x74746366, 0x774f4646, 0x774f4632]);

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

  if (parts[0] !== "apps" || parts.length > 4) return json(404, { error: "not_found" });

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

  if (parts[2] === "fonts") {
    if (parts.length === 3) {
      if (method === "GET") return json(200, { name: app.name, fonts: await store.fonts(app.name) });
      return json(405, { error: "method_not_allowed" }, { allow: "GET" });
    }
    const file = parts[3];
    if (method === "DELETE") {
      await store.removeFont(app.name, file);
      return new Response(null, { status: 204 });
    }
    if (method !== "PUT") return json(405, { error: "method_not_allowed" }, { allow: "PUT, DELETE" });
    if (!FONT_FILE.test(file)) return json(400, { error: "invalid_file", message: "A file name ending in .ttf, .otf, .ttc, .woff or .woff2; letters, digits, dots, dashes and underscores." });
    if (Number(request.headers.get("content-length") ?? 0) > FONT_UPLOAD) return json(413, { error: "too_large", limit: FONT_UPLOAD });
    const data = new Uint8Array(await request.arrayBuffer());
    if (data.length > FONT_UPLOAD) return json(413, { error: "too_large", limit: FONT_UPLOAD });
    if (data.length < 12 || !FONT_MAGIC.has(new DataView(data.buffer).getUint32(0))) return json(400, { error: "invalid_font", message: "The body must be the font file itself: TTF, OTF, TTC, WOFF or WOFF2." });
    const existing = await store.fonts(app.name);
    if (!existing.some((f) => f.file === file) && existing.length >= LIMITS.fonts) return json(409, { error: "too_many_fonts", limit: LIMITS.fonts });
    const font = { file, size: data.length, sha256: await sha256Hex(data), createdAt: now.toISOString() };
    await store.putFont(app.name, font, data);
    return json(201, { font });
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

const ADMIN_CSS = `
  .wrap { max-width: 760px; }
  main { padding-bottom: 48px; }
  h1 { font: 400 34px/1.1 var(--serif); letter-spacing: -.01em; margin: 24px 0 6px; }
  .lede { color: var(--soft); margin: 0 0 24px; }
  input { font: inherit; height: 44px; padding: 0 14px; border: 1px solid var(--line); border-radius: 10px; background: var(--sheet); color: var(--ink); min-width: 0; }
  input:focus { outline: 2px solid var(--ember); outline-offset: -1px; border-color: transparent; }
  .btn { height: 40px; padding: 0 16px; font-size: 14px; }
  .btn.primary { height: 44px; }
  .btn.danger:hover { color: var(--ember); border-color: var(--ember); }
  form, .row { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }
  #newName { flex: 1 1 220px; }
  .card { background: var(--sheet); border: 1px solid var(--line); border-radius: 14px; padding: 18px; margin: 12px 0; }
  .card > * + * { margin-top: 14px; }
  .card .btn { height: 36px; padding: 0 14px; font-size: 13.5px; }
  .card .bar-track { margin-top: 12px; }
  .spacer { flex: 1; }
  .name { font: 600 16px/1.3 var(--sans); flex: 1 1 160px; }
  .pill { display: inline-block; font: 500 11px/1 var(--sans); letter-spacing: .06em; text-transform: uppercase; padding: 5px 8px; border-radius: 999px; background: var(--code); color: var(--faint); margin-left: 8px; vertical-align: 2px; }
  .muted { color: var(--soft); font-size: 13.5px; }
  .used { font: 500 13px var(--mono); color: var(--soft); }
  .bar-track { height: 4px; border-radius: 4px; background: var(--code); margin-top: 12px; overflow: hidden; }
  .bar-fill { height: 100%; background: var(--ember); }
  .off { opacity: .6; }
  .key { font: 13px/1.5 var(--mono); word-break: break-all; background: var(--ember-soft); border: 1px solid var(--line); padding: 12px; border-radius: 10px; margin: 10px 0; }
  .days { font: 12.5px/1.7 var(--mono); color: var(--soft); margin-top: 12px; }
  .fonts { border-top: 1px solid var(--line); padding-top: 14px; }
  .fonts > * + * { margin-top: 10px; }
  input[type=number] { width: 110px; }
  #newLimit { width: 150px; }
  #msg { min-height: 1.4em; color: var(--ember); font-size: 14px; }
  .login { max-width: 420px; }
  .login input { flex: 1 1 220px; }
`;

const ADMIN_HTML = page(
  "PDFlare admin",
  "Manage the apps that use this PDFlare service.",
  `<header class="wrap bar">
  <a class="brand" href="/">${MARK}PDFlare</a>
  <nav class="nav"><a href="/docs">API</a><button id="signOut" class="btn" hidden>Sign out</button></nav>
</header>
<main class="wrap">
<h1>Admin</h1>
<p class="lede">Apps, keys, caps and usage for this service.</p>
<p id="msg"></p>
<section id="login" class="login">
  <form id="loginForm"><input id="pw" type="password" placeholder="Admin password" autocomplete="current-password" required /><button class="btn primary">Sign in</button></form>
</section>
<section id="app" hidden>
  <div class="card">
    <form id="addForm">
      <input id="newName" placeholder="App name, e.g. virtualcfo" required pattern="[a-z0-9][a-z0-9-]{0,39}" />
      <input id="newLimit" type="number" min="0" step="1" placeholder="Monthly cap" />
      <button class="btn primary">Add app</button>
    </form>
    <p class="muted">A cap of 0 or empty means no cap.</p>
    <div id="newKey" hidden></div>
  </div>
  <div id="list"></div>
</section>
</main>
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
  const c = document.createElement("button"); c.className = "btn primary"; c.textContent = "Copy key"; c.onclick = () => navigator.clipboard.writeText(key).then(() => (c.textContent = "Copied"));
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
    const fonts = el("div", { className: "fonts", hidden: true });
    const act = (label, fn) => el("button", { className: "btn", textContent: label, onclick: () => fn().then(load).catch((e) => say(e.message)) });
    const card = el("div", { className: "card" + (a.active ? "" : " off") },
      el("div", { className: "row" },
        el("span", { className: "name", textContent: a.name }, ...(a.active ? [] : [el("span", { className: "pill", textContent: "Paused" })])),
        el("span", { className: "used", textContent: a.used + (a.monthlyLimit ? " / " + a.monthlyLimit : "") + " renders in " + month })),
      ...(a.monthlyLimit ? [el("div", { className: "bar-track" }, el("div", { className: "bar-fill", style: "width:" + Math.min(100, (a.used / a.monthlyLimit) * 100) + "%" }))] : []),
      el("div", { className: "row" },
        el("span", { className: "muted", textContent: "Monthly cap" }), limit,
        act("Save cap", () => api("apps/" + a.name, "PATCH", { monthlyLimit: Number(limit.value || 0) })),
        el("span", { className: "spacer" }),
        act(a.active ? "Pause" : "Resume", () => api("apps/" + a.name, "PATCH", { active: !a.active })),
        el("button", { className: "btn", textContent: "New key", onclick: () => confirm("Replace the key for " + a.name + "? The old key stops working.") && api("apps/" + a.name + "/key", "POST").then((r) => { showKey(a.name, r.key); load(); }).catch((e) => say(e.message)) }),
        el("button", { className: "btn", textContent: "Usage", onclick: async () => { if (!days.hidden) return (days.hidden = true); const u = await api("apps/" + a.name + "/usage"); days.textContent = Object.keys(u.days).sort().map((d) => d.slice(8) + ": " + u.days[d]).join("  ·  ") || "No renders this month."; days.hidden = false; } }),
        el("button", { className: "btn", textContent: "Fonts", onclick: () => (fonts.hidden ? showFonts(a.name, fonts).catch((e) => say(e.message)) : (fonts.hidden = true)) }),
        el("button", { className: "btn danger", textContent: "Delete", onclick: () => confirm("Delete " + a.name + " and its usage? Its key stops working.") && api("apps/" + a.name, "DELETE").then(load).catch((e) => say(e.message)) })),
      days, fonts);
    list.append(card);
  }
}
async function showFonts(name, box) {
  const { fonts } = await api("apps/" + name + "/fonts");
  const pick = el("input", { type: "file", multiple: true, accept: ".ttf,.otf,.ttc,.woff,.woff2", hidden: true });
  pick.onchange = async () => {
    for (const f of pick.files) {
      const res = await fetch("/admin/api/apps/" + name + "/fonts/" + encodeURIComponent(f.name), { method: "PUT", headers: { authorization: "Bearer " + pw }, body: f });
      if (!res.ok) say(f.name + ": " + ((await res.json().catch(() => ({}))).message || res.status));
    }
    showFonts(name, box);
  };
  box.innerHTML = "";
  box.append(
    el("p", { className: "muted", textContent: "Fonts every render from " + name + " can use: TTF, OTF, TTC, WOFF or WOFF2, up to 1.9 MB each." }),
    ...fonts.map((f) => el("div", { className: "row" },
      el("span", { className: "used", textContent: f.file + "  ·  " + Math.round(f.size / 1024) + " KB" }),
      el("span", { className: "spacer" }),
      el("button", { className: "btn danger", textContent: "Remove", onclick: () => api("apps/" + name + "/fonts/" + encodeURIComponent(f.file), "DELETE").then(() => showFonts(name, box)).catch((e) => say(e.message)) }))),
    pick,
    el("button", { className: "btn", textContent: "Add fonts", onclick: () => pick.click() }));
  box.hidden = false;
}
function signOut() { pw = ""; sessionStorage.removeItem("pdflare-admin"); $("app").hidden = true; $("login").hidden = false; $("signOut").hidden = true; }
async function start() {
  try { await load(); $("login").hidden = true; $("app").hidden = false; $("signOut").hidden = false; say(""); } catch (e) { say(e.message); }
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
</script>`,
  ADMIN_CSS,
);
