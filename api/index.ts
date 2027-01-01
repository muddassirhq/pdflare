// Vercel front door: the same key check and routes as the Cloudflare Worker, with the compiler in the function itself.
// vercel.json sends every path here and bundles the fonts the build fetched.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { answerBody, Renderer } from "../container/server.ts";
import { LIMITS } from "../container/protocol.ts";
import { adminApi, adminPage, type AdminConfig } from "../src/admin.ts";
import { capReached, identify, today } from "../src/apps.ts";
import { fontHosts, resolveFonts } from "../src/fonts.ts";
import { fontFamilies, json, route } from "../src/gate.ts";
import { openApiDocument, scalarHtml } from "../src/openapi.ts";
import { ogImage } from "../src/og-image.ts";
import { homePage } from "../src/site.ts";
import { upstashFromEnv } from "../src/store-upstash.ts";

let renderer: Promise<Renderer> | null = null;

/** One compiler per function instance, started on the first render. */
function compiler(): Promise<Renderer> {
  renderer ??= (async () => {
    const workspace = process.env.WORKSPACE ?? "/tmp/pdflare-project";
    mkdirSync(workspace, { recursive: true });
    const r = new Renderer({ workspace, fontDirs: (process.env.FONT_DIRS ?? join(process.cwd(), ".fonts")).split(":") });
    await r.start();
    return r;
  })();
  return renderer;
}

const fromEnv = (): AdminConfig => ({ password: process.env.ADMIN_PASSWORD, store: upstashFromEnv(process.env), ui: process.env.ADMIN_UI });

export async function handle(request: Request, keys = process.env.RENDER_KEYS, admin: AdminConfig = fromEnv()): Promise<Response> {
  const r = route(request);
  if (r.kind === "error") return r.response;
  if (r.kind === "home") return homePage(request);
  if (r.kind === "og-image") return ogImage();
  if (r.kind === "health") return json(200, { ok: true });
  if (r.kind === "openapi") return json(200, openApiDocument);
  if (r.kind === "docs") return new Response(scalarHtml("/openapi.json", new URL(request.url).origin), { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  if (r.kind === "admin") return adminPage(admin);
  if (r.kind === "admin-api") return adminApi(request, admin);
  const caller = await identify(request.headers.get("authorization"), keys, admin.store);
  if (!caller) return json(401, { error: "unauthorized" }, { "www-authenticate": "Bearer" });
  if (r.kind === "fonts") return json(200, { fonts: fontFamilies() });
  const cap = await capReached(admin.store, caller);
  if (cap) return json(429, { error: "limit_reached", ...cap });
  const raw = Buffer.from(await request.arrayBuffer());
  if (raw.length > LIMITS.body) return json(413, { error: "too_large", limit: LIMITS.body });
  let body: unknown;
  try {
    body = JSON.parse(raw.toString("utf8"));
  } catch {
    return json(400, { error: "bad_request", message: "body is not JSON" });
  }
  const fonts = await resolveFonts(body, { app: caller.client, store: admin.store, hosts: fontHosts(process.env.FONT_HOSTS) });
  if (!fonts.ok) return json(fonts.status, { error: fonts.error, message: fonts.message });
  const out = await answerBody(await compiler(), fonts.body);
  if (out.status === 200) await admin.store?.bump(caller.client, today());
  return new Response(out.body as BodyInit, { status: out.status, headers: out.headers });
}

export default { fetch: (request: Request) => handle(request) };
