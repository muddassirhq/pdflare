// Vercel front door: the same key check and routes as the Cloudflare Worker, with the compiler in the function itself.
// vercel.json sends every path here and bundles the fonts the build fetched.

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { answer, Renderer } from "../container/server.ts";
import { LIMITS } from "../container/protocol.ts";
import { authenticate, fontFamilies, json, route } from "../src/gate.ts";
import { openApiDocument, scalarHtml } from "../src/openapi.ts";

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

export async function handle(request: Request, keys = process.env.RENDER_KEYS): Promise<Response> {
  const r = route(request);
  if (r.kind === "error") return r.response;
  if (r.kind === "health") return json(200, { ok: true });
  if (r.kind === "openapi") return json(200, openApiDocument);
  if (r.kind === "docs") return new Response(scalarHtml("/openapi.json"), { status: 200, headers: { "content-type": "text/html; charset=utf-8" } });
  if (!(await authenticate(request.headers.get("authorization"), keys))) return json(401, { error: "unauthorized" }, { "www-authenticate": "Bearer" });
  if (r.kind === "fonts") return json(200, { fonts: fontFamilies() });
  const raw = Buffer.from(await request.arrayBuffer());
  const out = await answer(await compiler(), raw.length > LIMITS.body ? null : raw);
  return new Response(out.body as BodyInit, { status: out.status, headers: out.headers });
}

export default { fetch: (request: Request) => handle(request) };
