// PDFlare Worker: compiles Typst to PDF or SVG for any app that holds a key.
// The Worker checks the key and the request's shape; the compile runs in a container (see Dockerfile).

import { Container, getRandom } from "@cloudflare/containers";
import { authenticate, fontFamilies, json, route } from "./gate.ts";
import { openApiDocument, scalarHtml } from "./openapi.ts";

export class RenderContainer extends Container {
  defaultPort = 8080;
  sleepAfter = "5m";
  enableInternet = false;
}

interface Env {
  RENDER_CONTAINER: DurableObjectNamespace<RenderContainer>;
  /** JSON object: client name to SHA-256 (hex) of its key. */
  RENDER_KEYS?: string;
}

/** Container instances requests are spread across. Matches max_instances in wrangler.jsonc. */
const INSTANCES = 3;

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const r = route(request);
    if (r.kind === "error") return r.response;
    if (r.kind === "health") return json(200, { ok: true });
    if (r.kind === "openapi") return json(200, openApiDocument);
    if (r.kind === "docs") return new Response(scalarHtml("/openapi.json"), { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
    const caller = await authenticate(request.headers.get("authorization"), env.RENDER_KEYS);
    if (!caller) return json(401, { error: "unauthorized" }, { "www-authenticate": "Bearer" });
    if (r.kind === "fonts") return json(200, { fonts: fontFamilies() });
    const container = await getRandom(env.RENDER_CONTAINER, INSTANCES);
    const forwarded = new Request("http://render/render", { method: "POST", headers: { "content-type": "application/json", "x-render-client": caller.client }, body: request.body });
    return container.fetch(forwarded);
  },
} satisfies ExportedHandler<Env>;
