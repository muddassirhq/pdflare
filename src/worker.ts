// PDFlare Worker: compiles Typst to PDF or SVG for any app that holds a key.
// The Worker checks the key and the request's shape; the compile runs in a container (see Dockerfile).

import { Container, getRandom } from "@cloudflare/containers";
import { adminApi, adminPage, type AdminConfig } from "./admin.ts";
import { LIMITS } from "../container/protocol.ts";
import { capReached, identify, today } from "./apps.ts";
import { fontHosts, resolveFonts } from "./fonts.ts";
import { fontFamilies, json, route } from "./gate.ts";
import { openApiDocument, scalarHtml } from "./openapi.ts";
import { ogImage } from "./og-image.ts";
import { homePage } from "./site.ts";
import { d1Store } from "./store-d1.ts";

export class RenderContainer extends Container {
  defaultPort = 8080;
  sleepAfter = "5m";
  enableInternet = false;
}

interface Env {
  RENDER_CONTAINER: DurableObjectNamespace<RenderContainer>;
  /** JSON object: client name to SHA-256 (hex) of its key. */
  RENDER_KEYS?: string;
  /** Turns on the admin API and page. */
  ADMIN_PASSWORD?: string;
  /** "off" hides the /admin page and keeps the API. */
  ADMIN_UI?: string;
  /** Apps, usage and uploaded fonts for the admin API (migrations/). */
  DB?: D1Database;
  /** Comma-separated hosts font links may use; "off" turns links off. */
  FONT_HOSTS?: string;
}

/** Container instances requests are spread across. Matches max_instances in wrangler.jsonc. */
const INSTANCES = 3;

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const admin: AdminConfig = { password: env.ADMIN_PASSWORD, store: env.DB ? d1Store(env.DB) : null, ui: env.ADMIN_UI };
    const r = route(request);
    if (r.kind === "error") return r.response;
    if (r.kind === "home") return homePage(request);
    if (r.kind === "og-image") return ogImage();
    if (r.kind === "health") return json(200, { ok: true });
    if (r.kind === "openapi") return json(200, openApiDocument);
    if (r.kind === "docs") return new Response(scalarHtml("/openapi.json", new URL(request.url).origin), { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    if (r.kind === "admin") return adminPage(admin);
    if (r.kind === "admin-api") return adminApi(request, admin);
    const caller = await identify(request.headers.get("authorization"), env.RENDER_KEYS, admin.store);
    if (!caller) return json(401, { error: "unauthorized" }, { "www-authenticate": "Bearer" });
    if (r.kind === "fonts") return json(200, { fonts: fontFamilies() });
    const cap = await capReached(admin.store, caller);
    if (cap) return json(429, { error: "limit_reached", ...cap });
    // The container has no network, so the Worker fetches font links and sends the fonts with the request.
    if (Number(request.headers.get("content-length") ?? 0) > LIMITS.body) return json(413, { error: "too_large", limit: LIMITS.body });
    const raw = await request.text();
    if (raw.length > LIMITS.body) return json(413, { error: "too_large", limit: LIMITS.body });
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return json(400, { error: "bad_request", message: "body is not JSON" });
    }
    const fonts = await resolveFonts(body, { app: caller.client, store: admin.store, hosts: fontHosts(env.FONT_HOSTS) });
    if (!fonts.ok) return json(fonts.status, { error: fonts.error, message: fonts.message });
    const container = await getRandom(env.RENDER_CONTAINER, INSTANCES);
    const forwarded = new Request("http://render/render", { method: "POST", headers: { "content-type": "application/json", "x-render-client": caller.client }, body: fonts.body === body ? raw : JSON.stringify(fonts.body) });
    const res = await container.fetch(forwarded);
    if (res.status === 200 && admin.store) ctx.waitUntil(admin.store.bump(caller.client, today()));
    return res;
  },
} satisfies ExportedHandler<Env>;
