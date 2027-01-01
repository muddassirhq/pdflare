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
  [hidden] { display: none !important; }
  .wrap { max-width: 1120px; }
  .nav { align-items: center; gap: 16px; }
  main { padding-top: 34px !important; padding-bottom: 64px !important; }
  h1 { font: 400 clamp(34px,5vw,48px)/1.08 var(--serif); letter-spacing: -.02em; margin: 0 0 6px; }
  h2 { font: 400 28px/1.2 var(--serif); letter-spacing: -.01em; margin: 0; }
  h3 { font: 600 17px/1.4 var(--sans); margin: 0; overflow-wrap: anywhere; }
  .eyebrow { font: 600 11px/1.3 var(--sans); letter-spacing: .12em; text-transform: uppercase; color: var(--ember); margin: 0 0 12px; }
  .lede { color: var(--soft); margin: 0 0 28px; }
  .muted { color: var(--soft); font-size: 13px; margin: 0; }
  .row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
  .spacer { flex: 1; }
  .btn { min-height: 44px; height: auto; padding: 10px 16px; font-size: 14px; line-height: 1.25; justify-content: center; }
  .btn.small { min-height: 40px; font-size: 13px; padding: 8px 14px; }
  .btn:focus-visible, a:focus-visible { outline: 2px solid var(--ember); outline-offset: 3px; }
  .btn:disabled { cursor: not-allowed; opacity: .48; }
  .btn.danger { color: var(--ember); }
  .btn.danger:hover { border-color: var(--ember); }
  .label, label { display: block; font: 600 13px/1.4 var(--sans); color: var(--ink); }
  .field { display: grid; gap: 7px; min-width: 0; }
  input { font: inherit; height: 44px; padding: 0 14px; border: 1px solid var(--line); border-radius: 10px; background: var(--sheet); color: var(--ink); min-width: 0; width: 100%; }
  input:focus { outline: 2px solid var(--ember); outline-offset: -1px; border-color: transparent; }
  input[type=file] { padding: 8px; height: auto; min-height: 44px; }
  input[type=file]::file-selector-button { border: 0; border-radius: 7px; background: var(--code); color: var(--ink); font: inherit; margin-right: 10px; padding: 5px 9px; cursor: pointer; }
  .card { background: var(--sheet); border: 1px solid var(--line); border-radius: 16px; padding: 22px; min-width: 0; }
  .card > * + * { margin-top: 16px; }
  .login { max-width: 460px; }
  .login form { display: grid; gap: 14px; }
  .login .btn { justify-self: start; }
  .notice { border: 1px solid var(--line); border-left: 3px solid var(--ember); border-radius: 10px; padding: 12px 14px; background: var(--sheet); margin: 0 0 18px; overflow-wrap: anywhere; }
  .notice[data-kind=error] { background: var(--ember-soft); }
  .notice[role=status]:empty { display: none; }
  .summary { display: grid; grid-template-columns: repeat(3,minmax(0,1fr)); gap: 12px; margin-bottom: 22px; }
  .metric { background: var(--sheet); border: 1px solid var(--line); border-radius: 14px; padding: 16px 20px; }
  .metric p { font-size: 13px; color: var(--soft); margin: 0 0 4px; }
  .metric strong { display: block; font: 400 34px/1.1 var(--serif); font-variant-numeric: tabular-nums; }
  .create-grid { display: grid; grid-template-columns: minmax(0,1fr) minmax(140px,190px) auto; align-items: end; gap: 12px; }
  .section-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin: 28px 0 14px; }
  #list { display: grid; gap: 12px; }
  .app-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px; }
  .app-name { min-width: 0; }
  .pill { display: inline-flex; align-items: center; gap: 6px; font: 600 11px/1.2 var(--sans); padding: 6px 9px; border-radius: 999px; background: var(--code); color: var(--soft); white-space: nowrap; }
  .pill::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
  .pill.active { color: #31664b; background: #e9f4eb; }
  @media (prefers-color-scheme: dark) { .pill.active { color: #9ad5ad; background: #24372b; } }
  .usage { display: grid; gap: 6px; }
  .usage strong { font-size: 15px; font-variant-numeric: tabular-nums; }
  progress { width: 100%; height: 7px; border: 0; appearance: none; border-radius: 999px; overflow: hidden; background: var(--code); accent-color: var(--ember); }
  progress::-webkit-progress-bar { background: var(--code); border-radius: 999px; }
  progress::-webkit-progress-value { background: var(--ember); border-radius: 999px; }
  progress::-moz-progress-bar { background: var(--ember); border-radius: 999px; }
  .actions { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 10px; }
  .cap-form { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-end; min-width: 0; }
  .cap-form input { width: 132px; }
  .actions .danger { margin-left: auto; }
  .panel { border-top: 1px solid var(--line); padding-top: 16px; min-width: 0; }
  .panel > * + * { margin-top: 12px; }
  .table-wrap { overflow-x: auto; max-width: 100%; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; text-align: left; }
  th { color: var(--soft); font-size: 12px; font-weight: 600; }
  th, td { padding: 10px 8px; border-bottom: 1px solid var(--line); vertical-align: top; overflow-wrap: anywhere; }
  td:last-child, th:last-child { text-align: right; }
  .font-table td:first-child { width: 50%; font-family: var(--mono); }
  .font-table td:nth-child(2) { white-space: nowrap; }
  .key-box { border-color: var(--ember); background: var(--ember-soft); margin-bottom: 20px; }
  .key { display: block; font: 13px/1.6 var(--mono); overflow-wrap: anywhere; word-break: break-all; background: var(--sheet); border: 1px solid var(--line); padding: 14px; border-radius: 10px; user-select: all; }
  .empty { text-align: center; padding: 32px 20px; border: 1px dashed var(--line); border-radius: 14px; color: var(--soft); }
  dialog { width: min(460px,calc(100vw - 32px)); border: 1px solid var(--line); border-radius: 16px; padding: 24px; background: var(--sheet); color: var(--ink); }
  dialog::backdrop { background: rgba(0,0,0,.55); }
  dialog p { color: var(--soft); overflow-wrap: anywhere; }
  dialog .row { justify-content: flex-end; }
  @media(max-width: 620px) {
    .wrap { padding-left: 16px; padding-right: 16px; }
    .bar { height: 62px; }
    main { padding-top: 24px !important; }
    .card { padding: 16px; }
    .summary { gap: 6px; }
    .metric { padding: 12px; }
    .metric p { font-size: 11px; }
    .metric strong { font-size: 25px; }
    .create-grid { grid-template-columns: 1fr; }
    .create-grid .btn, .login .btn { width: 100%; }
    .actions { align-items: stretch; }
    .cap-form { width: 100%; }
    .cap-form .field { flex: 1; }
    .cap-form input { width: 100%; }
    .actions > .btn { flex: 1 1 calc(50% - 10px); min-height: 44px; margin: 0; }
    .font-table th, .font-table td { padding: 8px 4px; }
    .font-table td:first-child { font-size: 12px; width: 44%; }
    .btn.small { min-height: 44px; }
  }
`;

const ADMIN_SCRIPT = String.raw`
"use strict";
const $ = id => document.getElementById(id);
const fmt = value => Number(value || 0).toLocaleString();
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
};
const button = (label, onClick, kind = "", accessible = "") => {
  const b = el("button", {type: "button", className: "btn small" + (kind ? " " + kind : ""), textContent: label});
  if (accessible) b.setAttribute("aria-label", accessible);
  b.addEventListener("click", () => onClick(b));
  return b;
};
const table = (headers, rows, className = "") => {
  const t = el("table", {className});
  const head = el("thead", {}, el("tr", {}, ...headers.map(h => {const th = el("th", {textContent: h}); th.scope = "col"; return th;})));
  const data = el("tbody", {}, ...rows.map(row => el("tr", {}, ...row.map(value => el("td", {}, value)))));
  t.append(head, data);
  return el("div", {className: "table-wrap"}, t);
};
const pathFor = name => "apps/" + encodeURIComponent(name);
function savedPassword() {
  try { return sessionStorage.getItem("pdflare-admin") || ""; } catch { return ""; }
}
let pw = savedPassword(), authenticated = false, generation = 0, busy = false, requestAbort = new AbortController();
let currentMonth = "", openPanels = new Map();
let activeConfirmation = null;
function notice(message = "", kind = "info") {
  const node = $("msg");
  node.textContent = message;
  node.dataset.kind = kind;
  // Keep the live region persistent, so dynamic status and errors are announced.
}
function clearKey() {
  $("newKey").replaceChildren();
  $("newKey").hidden = true;
  delete $("newKey").dataset.app;
}
function signOut(showMessage = true) {
  generation++;
  requestAbort.abort();
  requestAbort = new AbortController();
  busy = false;
  pw = "";
  authenticated = false;
  currentMonth = "";
  openPanels.clear();
  try { sessionStorage.removeItem("pdflare-admin"); } catch {}
  if ($("confirmDialog").open) $("confirmDialog").close("cancel");
  clearKey();
  $("list").replaceChildren();
  $("addForm").reset();
  $("pw").value = "";
  $("app").hidden = true;
  $("login").hidden = false;
  $("signOut").hidden = true;
  $("loginSubmit").disabled = false;
  $("loginSubmit").textContent = "Sign in";
  if (showMessage) notice("Signed out.");
  $("pw").focus();
}
class StaleSession extends Error {}
async function api(path, method = "GET", value, raw = false) {
  const token = generation;
  const headers = {authorization: "Bearer " + pw};
  if (value !== undefined && !raw) headers["content-type"] = "application/json";
  const res = await fetch("/admin/api/" + path, {
    method, headers, signal: requestAbort.signal, cache: "no-store",
    body: value === undefined ? undefined : raw ? value : JSON.stringify(value)
  });
  if (token !== generation) throw new StaleSession();
  if (res.status === 401) {
    signOut(false);
    notice("Your password was not accepted. Please sign in again.", "error");
    throw new StaleSession();
  }
  const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (token !== generation) throw new StaleSession();
  if (!res.ok) throw new Error(data.message || (data.error ? String(data.error).replaceAll("_", " ") : "Request failed (" + res.status + ")"));
  return data;
}
function report(error) {
  if (error instanceof StaleSession || error.name === "AbortError") return;
  notice(error.message || "Something went wrong. Please retry.", "error");
}
function refocus(button) {
  if (button && button.isConnected) button.focus();
}
async function run(control, label, work, success = "") {
  if (busy || !authenticated) return;
  const token = generation, original = control?.textContent;
  busy = true;
  if (control) { control.disabled = true; control.textContent = label; }
  $("app").setAttribute("aria-busy", "true");
  try {
    await work(token);
    if (token === generation && success) notice(success, "success");
  } catch (error) {
    if (token === generation) report(error);
  } finally {
    if (token === generation) {
      busy = false;
      $("app").removeAttribute("aria-busy");
      if (control && control.isConnected) { control.disabled = false; control.textContent = original; }
    }
  }
}
function confirmAction(title, message, label) {
  if (activeConfirmation) return Promise.resolve(false);
  const dialog = $("confirmDialog");
  if (typeof dialog.showModal !== "function") return Promise.resolve(window.confirm(message));
  const previous = document.activeElement;
  $("confirmTitle").textContent = title;
  $("confirmText").textContent = message;
  $("confirmSubmit").textContent = label;
  return new Promise(resolve => {
    activeConfirmation = resolve;
    const finish = () => {
      dialog.removeEventListener("close", finish);
      activeConfirmation = null;
      refocus(previous);
      resolve(dialog.returnValue === "confirm");
    };
    dialog.addEventListener("close", finish, {once: true});
    dialog.returnValue = "cancel";
    dialog.showModal();
    $("confirmCancel").focus();
  });
}
async function showKey(name, key) {
  const box = $("newKey");
  box.dataset.app = name;
  box.replaceChildren();
  const title = el("h2", {textContent: "New API key"});
  title.id = "keyTitle";
  const warning = el("p", {textContent: "Copy the key for " + name + " now. It is shown only once and cannot be retrieved later.", className: "muted"});
  const code = el("code", {className: "key", textContent: key});
  code.tabIndex = 0;
  const copy = button("Copy key", async b => {
    try {
      if (!navigator.clipboard) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(key);
      if (b.isConnected) { b.textContent = "Copied"; notice("API key copied.", "success"); }
    } catch {
      if (!b.isConnected) return;
      const selection = window.getSelection();
      if (selection) { const range = document.createRange(); range.selectNodeContents(code); selection.removeAllRanges(); selection.addRange(range); }
      notice("Automatic copy is unavailable. The key is selected; copy it manually.", "error");
      code.focus();
    }
  }, "primary");
  const done = button("Done", () => {
    clearKey();
    $("newName").focus();
    notice("Key hidden. It will not be displayed again.");
  });
  box.append(title, warning, code, el("div", {className: "row"}, copy, done));
  box.hidden = false;
  box.scrollIntoView({block: "nearest"});
  code.focus();
}
function keyReady() {
  if (!$("newKey").hidden) { notice("Copy or dismiss the currently displayed API key before creating another one.", "error"); $("newKey").scrollIntoView({block: "nearest"}); return false; }
  return true;
}
function updateSummary(apps, month) {
  $("appCount").textContent = fmt(apps.length);
  $("activeCount").textContent = fmt(apps.filter(app => app.active).length);
  $("renderCount").textContent = fmt(apps.reduce((sum, app) => sum + Number(app.used || 0), 0));
  $("monthLabel").textContent = "Usage in " + month;
}
async function load() {
  const data = await api("apps");
  currentMonth = data.month;
  updateSummary(data.apps, data.month);
  renderApps(data.apps, data.month);
}
function focusKey(name, key) {
  return Array.from(document.querySelectorAll("[data-restore-focus]")).find(node => node.dataset.restoreFocus === name + ":" + key);
}
async function refreshApp(name, elementKey) {
  await load();
  refocus(focusKey(name, elementKey));
}
function renderApps(apps, month) {
  const list = $("list");
  list.replaceChildren();
  for (const name of openPanels.keys()) if (!apps.some(a => a.name === name)) openPanels.delete(name);
  if (!apps.length) {
    list.append(el("div", {className: "empty", textContent: "No apps yet. Create your first app above to issue an API key and start tracking usage."}));
    return;
  }
  for (const app of apps) {
    const name = app.name;
    const path = pathFor(name);
    const panelState = openPanels.get(name) || {};
    const cap = el("input", {type: "number", min: 0, step: 1, value: String(app.monthlyLimit)});
    const capLabel = el("label", {textContent: "Monthly cap"});
    cap.id = "cap-" + name;
    capLabel.htmlFor = cap.id;
    const save = el("button", {type: "submit", className: "btn small", textContent: "Save cap"});
    save.dataset.restoreFocus = name + ":cap";
    const capForm = el("form", {className: "cap-form"}, el("div", {className: "field"}, capLabel, cap), save);
    capForm.addEventListener("submit", event => {
      event.preventDefault();
      if (!capForm.reportValidity()) return;
      const monthlyLimit = Number(cap.value || 0);
      if (!Number.isSafeInteger(monthlyLimit) || monthlyLimit < 0) return notice("Enter a non-negative whole number.", "error");
      run(save, "Saving…", async () => {
        await api(path, "PATCH", {monthlyLimit});
        await refreshApp(name, "cap");
      }, "Monthly cap saved for " + name + ".");
    });
    const state = el("span", {className: "pill" + (app.active ? " active" : ""), textContent: app.active ? "Active" : "Paused"});
    const usageText = fmt(app.used) + (app.monthlyLimit ? " / " + fmt(app.monthlyLimit) : "") + " renders";
    const usage = el("div", {className: "usage"}, el("div", {className: "row"},
      el("strong", {textContent: usageText}), el("span", {className: "muted", textContent: app.monthlyLimit ? "This month" : "This month · No cap"})));
    if (app.monthlyLimit) {
      const bar = el("progress", {max: app.monthlyLimit, value: Math.min(app.monthlyLimit, app.used)});
      bar.setAttribute("aria-label", "Monthly render quota for " + name);
      bar.setAttribute("aria-valuetext", usageText);
      usage.append(bar);
      if (app.used >= app.monthlyLimit) usage.append(el("p", {className: "muted", textContent: "Monthly cap reached."}));
    }
    const usagePanel = el("section", {className: "panel", hidden: !panelState.usage, id: "usage-" + name});
    const fontsPanel = el("section", {className: "panel", hidden: !panelState.fonts, id: "fonts-" + name});
    const pause = button(app.active ? "Pause" : "Resume", b => run(b, "Saving…", async () => {
      await api(path, "PATCH", {active: !app.active});
      await refreshApp(name, "pause");
    }, name + (app.active ? " paused." : " resumed.")), "", (app.active ? "Pause " : "Resume ") + name);
    pause.dataset.restoreFocus = name + ":pause";
    const rotate = button("New key", async b => {
      if (busy || !keyReady() || !(await confirmAction("Replace API key?", "The current key for " + name + " will stop working immediately. You will need to update the app with the replacement.", "Replace key"))) return;
      run(b, "Replacing…", async () => {
        const result = await api(path + "/key", "POST");
        await showKey(name, result.key);
        await load();
      }, "Replacement key created. Copy it now.");
    }, "", "Replace key for " + name);
    const usageButton = button(panelState.usage ? "Hide usage" : "Usage", async b => {
      if (busy) return;
      panelState.usage = usagePanel.hidden;
      openPanels.set(name, panelState);
      usagePanel.hidden = !panelState.usage;
      b.textContent = panelState.usage ? "Hide usage" : "Usage";
      b.setAttribute("aria-expanded", String(panelState.usage));
      if (panelState.usage) await showUsage(name, usagePanel, panelState.month || month, panelState);
    }, "", "View usage for " + name);
    usageButton.setAttribute("aria-controls", usagePanel.id);
    usageButton.setAttribute("aria-expanded", String(!!panelState.usage));
    const fontsButton = button(panelState.fonts ? "Hide fonts" : "Fonts", async b => {
      if (busy) return;
      panelState.fonts = fontsPanel.hidden;
      openPanels.set(name, panelState);
      fontsPanel.hidden = !panelState.fonts;
      b.textContent = panelState.fonts ? "Hide fonts" : "Fonts";
      b.setAttribute("aria-expanded", String(panelState.fonts));
      if (panelState.fonts) await showFonts(name, fontsPanel);
    }, "", "Manage fonts for " + name);
    fontsButton.setAttribute("aria-controls", fontsPanel.id);
    fontsButton.setAttribute("aria-expanded", String(!!panelState.fonts));
    const remove = button("Delete", async b => {
      if (busy || !(await confirmAction("Delete app?", "Delete " + name + " and its usage? The API key will stop working. This cannot be undone.", "Delete app"))) return;
      run(b, "Deleting…", async () => {
        await api(path, "DELETE");
        openPanels.delete(name);
        if ($("newKey").dataset.app === name) clearKey();
        await load();
        $("appsTitle").focus();
      }, name + " deleted.");
    }, "danger", "Delete " + name);
    const card = el("article", {className: "card"},
      el("div", {className: "app-head"}, el("div", {className: "app-name"}, el("h3", {textContent: name}), el("p", {className: "muted", textContent: "Created " + (app.createdAt || "").slice(0,10)})), state),
      usage, el("div", {className: "actions"}, capForm, pause, rotate, usageButton, fontsButton, remove), usagePanel, fontsPanel);
    list.append(card);
    if (panelState.usage) void showUsage(name, usagePanel, panelState.month || month, panelState);
    if (panelState.fonts) void showFonts(name, fontsPanel);
  }
}
async function showUsage(name, box, month, state) {
  const token = generation;
  const input = el("input", {type: "month", value: month});
  input.id = "month-" + name;
  const label = el("label", {textContent: "Usage month"}); label.htmlFor = input.id;
  const submit = el("button", {type: "submit", className: "btn small", textContent: "Show month"});
  const form = el("form", {className: "cap-form"}, el("div", {className: "field"}, label, input), submit);
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!input.reportValidity() || !input.value) return;
    state.month = input.value;
    void showUsage(name, box, input.value, state);
  });
  const result = el("div", {"className": "muted", textContent: "Loading usage…"});
  result.setAttribute("role", "status");
  box.replaceChildren(el("h3", {textContent: "Daily usage"}), form, result);
  try {
    const data = await api(pathFor(name) + "/usage?month=" + encodeURIComponent(month));
    if (token !== generation || !box.isConnected || !result.isConnected) return;
    const rows = Object.keys(data.days || {}).sort().map(day => [day, fmt(data.days[day])]);
    result.replaceChildren(el("p", {textContent: fmt(data.total) + " total renders in " + data.month}), ...(rows.length ? [table(["Date", "Renders"], rows)] : [el("p", {textContent: "No renders this month."})]));
  } catch (error) {
    if (token !== generation || !result.isConnected || error instanceof StaleSession) return;
    result.replaceChildren(el("p", {textContent: error.message}), button("Retry", () => showUsage(name, box, month, state)));
  }
}
async function showFonts(name, box) {
  const token = generation, path = pathFor(name) + "/fonts";
  const loading = el("p", {className: "muted", textContent: "Loading fonts…"});
  loading.setAttribute("role", "status");
  box.replaceChildren(el("h3", {textContent: "Custom fonts"}), loading);
  try {
    const result = await api(path);
    if (token !== generation || !box.isConnected || !loading.isConnected) return;
    const fonts = result.fonts || [];
    const rows = fonts.map(font => [
      font.file,
      fmt(Math.round(font.size / 1024)) + " KB",
      button("Remove", async b => {
        if (busy || !(await confirmAction("Remove font?", "Remove " + font.file + " from " + name + "? Future renders using it may fail or use a fallback font.", "Remove font"))) return;
        run(b, "Removing…", async () => { await api(path + "/" + encodeURIComponent(font.file), "DELETE"); await showFonts(name, box); }, "Font removed.");
      }, "danger", "Remove font " + font.file)
    ]);
    const pick = el("input", {type: "file", multiple: true, accept: ".ttf,.otf,.ttc,.woff,.woff2"});
    pick.id = "font-upload-" + name;
    const pickLabel = el("label", {textContent: "Choose font files"}); pickLabel.htmlFor = pick.id;
    const upload = el("button", {type: "submit", className: "btn small primary", textContent: "Upload fonts", disabled: true});
    pick.addEventListener("change", () => { upload.disabled = !pick.files?.length; });
    const form = el("form", {className: "row"}, el("div", {className: "field spacer"}, pickLabel, pick), upload);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (busy || !pick.files?.length) return;
      const files = Array.from(pick.files);
      const replaces = files.filter(file => fonts.some(font => font.file === file.name));
      if (replaces.length && !(await confirmAction("Replace existing fonts?", "Existing fonts with the same file names will be overwritten: " + replaces.map(file => file.name).join(", "), "Replace and upload"))) return;
      run(upload, "Uploading…", async () => {
        const failures = [];
        for (const file of files) {
          if (token !== generation) throw new StaleSession();
          if (file.size > 1900000) { failures.push(file.name + ": exceeds 1.9 MB"); continue; }
          if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}\.(ttf|otf|ttc|woff2?)$/i.test(file.name)) { failures.push(file.name + ": invalid file name or extension"); continue; }
          try { await api(path + "/" + encodeURIComponent(file.name), "PUT", file, true); }
          catch (error) {
            if (error instanceof StaleSession || error.name === "AbortError") throw error;
            failures.push(file.name + ": " + error.message);
          }
        }
        await showFonts(name, box);
        if (failures.length) notice("Font upload finished with errors: " + failures.join("; "), "error");
        else notice("Fonts uploaded.", "success");
      });
    });
    box.replaceChildren(el("h3", {textContent: "Custom fonts"}),
      el("p", {className: "muted", textContent: "Fonts available to every render from " + name + ". TTF, OTF, TTC, WOFF, WOFF2; up to 1.9 MB per file."}),
      rows.length ? table(["File", "Size", "Actions"], rows, "font-table") : el("p", {className: "muted", textContent: "No custom fonts uploaded."}), form);
  } catch (error) {
    if (token !== generation || !loading.isConnected || error instanceof StaleSession) return;
    box.replaceChildren(el("h3", {textContent: "Custom fonts"}), el("p", {className: "muted", textContent: error.message}), button("Retry", () => showFonts(name, box)));
  }
}
async function start() {
  const token = generation;
  $("loginSubmit").disabled = true;
  $("loginSubmit").textContent = "Signing in…";
  notice("Signing in…");
  try {
    await load();
    if (token !== generation) return;
    authenticated = true;
    try { sessionStorage.setItem("pdflare-admin", pw); } catch {}
    $("login").hidden = true;
    $("app").hidden = false;
    $("signOut").hidden = false;
    $("pw").value = "";
    notice("");
    $("adminTitle").focus();
  } catch (error) {
    if (token === generation) report(error);
  } finally {
    if (token === generation) {
      $("loginSubmit").disabled = false;
      $("loginSubmit").textContent = "Sign in";
    }
  }
}
$("loginForm").addEventListener("submit", event => {
  event.preventDefault();
  if ($("loginSubmit").disabled || !$("loginForm").reportValidity()) return;
  pw = $("pw").value;
  void start();
});
$("addForm").addEventListener("submit", event => {
  event.preventDefault();
  if (busy || !keyReady() || !$("addForm").reportValidity()) return;
  const name = $("newName").value.trim(), monthlyLimit = Number($("newLimit").value || 0);
  if (!Number.isSafeInteger(monthlyLimit) || monthlyLimit < 0) return notice("Enter a non-negative whole number.", "error");
  run($("addSubmit"), "Creating…", async () => {
    const result = await api("apps", "POST", {name, monthlyLimit});
    $("addForm").reset();
    await showKey(result.app.name, result.key);
    await load();
  }, "App created. Copy the new key now.");
});
$("signOut").addEventListener("click", () => signOut());
$("refresh").addEventListener("click", event => run(event.currentTarget, "Refreshing…", load, "App list refreshed."));
if (pw) void start();
`;

const ADMIN_HTML = page(
  "PDFlare admin",
  "Manage the apps that use this PDFlare service.",
  `<header class="wrap bar">
  <a class="brand" href="/">${MARK}PDFlare</a>
  <nav class="nav" aria-label="Admin navigation">
    <a href="/docs">API docs</a>
    <button id="signOut" class="btn small" type="button" hidden>Sign out</button>
  </nav>
</header>
<main class="wrap">
  <p class="eyebrow">Administration</p>
  <h1 id="adminTitle" tabindex="-1">Service dashboard</h1>
  <p class="lede">Manage your apps, API keys, render quotas and custom fonts.</p>
  <p id="msg" class="notice" role="status" aria-live="polite" aria-atomic="true"></p>
  <section id="login" class="card login" aria-labelledby="loginTitle">
    <h2 id="loginTitle">Sign in</h2>
    <p class="muted">Use this deployment’s admin password to manage connected applications.</p>
    <form id="loginForm">
      <div class="field">
        <label for="pw">Admin password</label>
        <input id="pw" type="password" autocomplete="current-password" required />
      </div>
      <button id="loginSubmit" class="btn primary" type="submit">Sign in</button>
    </form>
  </section>
  <section id="app" hidden aria-label="Admin dashboard">
    <div class="summary" aria-label="Service overview">
      <div class="metric"><p>Total apps</p><strong id="appCount">0</strong></div>
      <div class="metric"><p>Active apps</p><strong id="activeCount">0</strong></div>
      <div class="metric"><p id="monthLabel">Renders this month</p><strong id="renderCount">0</strong></div>
    </div>
    <section id="newKey" class="card key-box" aria-labelledby="keyTitle" hidden></section>
    <section class="card" aria-labelledby="createTitle">
      <h2 id="createTitle">Create an app</h2>
      <form id="addForm" class="create-grid">
        <div class="field">
          <label for="newName">App name</label>
          <input id="newName" placeholder="e.g. virtualcfo" autocomplete="off" required pattern="[a-z0-9](?:[a-z0-9]|-){0,39}" maxlength="40" aria-describedby="nameHelp" />
        </div>
        <div class="field">
          <label for="newLimit">Monthly render cap</label>
          <input id="newLimit" type="number" min="0" step="1" placeholder="0" aria-describedby="limitHelp" />
        </div>
        <button id="addSubmit" class="btn primary" type="submit">Add app</button>
      </form>
      <p class="muted" id="nameHelp">Use lowercase letters, digits and dashes; up to 40 characters.</p>
      <p class="muted" id="limitHelp">A cap of 0 or empty means no monthly cap.</p>
    </section>
    <div class="section-head">
      <h2 id="appsTitle" tabindex="-1">Applications</h2>
      <button id="refresh" class="btn small" type="button">Refresh</button>
    </div>
    <div id="list" aria-label="Applications"><div class="empty">Loading apps…</div></div>
  </section>
</main>
<dialog id="confirmDialog" aria-labelledby="confirmTitle" aria-describedby="confirmText">
  <h2 id="confirmTitle">Confirm action</h2>
  <p id="confirmText"></p>
  <form method="dialog" class="row">
    <button id="confirmCancel" class="btn small" type="submit" value="cancel" autofocus>Cancel</button>
    <button id="confirmSubmit" class="btn danger" type="submit" value="confirm">Confirm</button>
  </form>
</dialog>
<script>${ADMIN_SCRIPT}</script>`,
  ADMIN_CSS,
  { robots: "noindex, nofollow" },
);
