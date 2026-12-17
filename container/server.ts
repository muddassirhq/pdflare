// The container's HTTP server. The Worker front door has already checked the caller's key; this server checks the
// request itself and compiles it.

import { createServer, type IncomingMessage, type Server } from "node:http";
import { Worker } from "node:worker_threads";
import { createHash } from "node:crypto";
import type { Job, Outcome } from "./compile.ts";
import { FontError, toSfnt } from "./fonts.ts";
import { base64Length, checkRequest, LIMITS, type RenderRequest } from "./protocol.ts";

export interface RendererOptions {
  /** An empty folder: the only place a template can read from, besides the files it is sent. */
  workspace: string;
  fontDirs: string[];
  /** Custom fonts, loaded after the ones in fontDirs. */
  fontBlobs?: Buffer[];
  timeoutMs?: number;
}

/** Compile threads kept for custom font sets, besides the one with only the built-in fonts. */
const FONT_SETS = 3;

export type RenderResult = Outcome | { ok: false; timeout: true };

/** Holds the compile thread, runs one job at a time, and replaces the thread after a time-out. */
export class Renderer {
  private worker: Worker | null = null;
  private ready: Promise<void> = Promise.resolve();
  private tail: Promise<unknown> = Promise.resolve();
  private next = 1;
  private readonly options: RendererOptions;
  /** Renderers for custom font sets, by a hash of their files, least recently used first. */
  private readonly sets = new Map<string, Promise<Renderer>>();

  constructor(options: RendererOptions) {
    this.options = options;
  }

  start(): Promise<void> {
    const { workspace, fontDirs, fontBlobs } = this.options;
    const worker = new Worker(new URL("./compile.ts", import.meta.url), { workerData: { workspace, fontDirs, fontBlobs } });
    this.worker = worker;
    this.ready = new Promise((resolve, reject) => {
      worker.once("message", () => resolve());
      worker.once("error", reject);
    });
    return this.ready;
  }

  /** Throws FontError when a custom font can't be read. */
  async render(request: RenderRequest): Promise<RenderResult> {
    if (request.fonts.length) return (await this.withFonts(request.fonts)).render({ ...request, fonts: [] });
    const job = this.tail.then(() => this.once(request));
    this.tail = job.catch(() => undefined);
    return job;
  }

  private async once(request: RenderRequest): Promise<RenderResult> {
    await this.ready;
    const worker = this.worker;
    if (!worker) throw new Error("renderer not started");
    const id = this.next++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        worker.off("message", onMessage);
        void worker.terminate();
        void this.start();
        resolve({ ok: false, timeout: true });
      }, this.options.timeoutMs ?? LIMITS.compile);
      const onMessage = (m: Outcome) => {
        if (m.id !== id) return;
        clearTimeout(timer);
        worker.off("message", onMessage);
        resolve(m);
      };
      worker.on("message", onMessage);
      worker.postMessage({ id, request } satisfies Job);
    });
  }

  private withFonts(fonts: RenderRequest["fonts"]): Promise<Renderer> {
    const hash = createHash("sha256");
    for (const f of fonts) hash.update(f.base64).update(",");
    const key = hash.digest("hex");
    let set = this.sets.get(key);
    if (set) this.sets.delete(key);
    else
      set = (async () => {
        const fontBlobs = await Promise.all(fonts.map((f) => toSfnt(f.name, Buffer.from(f.base64, "base64"))));
        const r = new Renderer({ ...this.options, fontBlobs });
        await r.start();
        return r;
      })();
    this.sets.set(key, set);
    set.catch(() => this.sets.get(key) === set && this.sets.delete(key));
    for (const [old, r] of this.sets) {
      if (this.sets.size <= FONT_SETS) break;
      this.sets.delete(old);
      void r.then((x) => x.tail.then(() => x.close())).catch(() => undefined);
    }
    return set;
  }

  async close(): Promise<void> {
    await Promise.all([...this.sets.values()].map((r) => r.then((x) => x.close()).catch(() => undefined)));
    this.sets.clear();
    await this.worker?.terminate();
    this.worker = null;
  }
}

/** The container also takes the fonts the front door adds to a request. */
const WIRE_LIMIT = LIMITS.body + base64Length(LIMITS.fontBytes) + 64 * 1024;

async function readBody(req: IncomingMessage): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > WIRE_LIMIT) return null;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

type Answer = { status: number; headers: Record<string, string>; body: string | Uint8Array };
const reply = (status: number, body: unknown): Answer => ({ status, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** A checked and compiled answer to one render request body, for any HTTP front end. */
export async function answer(renderer: Renderer, raw: Buffer | null): Promise<Answer> {
  if (!raw) return reply(413, { error: "too_large", limit: LIMITS.body });
  let body: unknown;
  try {
    body = JSON.parse(raw.toString("utf8"));
  } catch {
    return reply(400, { error: "bad_request", message: "body is not JSON" });
  }
  return answerBody(renderer, body);
}

/** The same, for a body that is already parsed. */
export async function answerBody(renderer: Renderer, body: unknown): Promise<Answer> {
  const json = reply;
  const checked = checkRequest(body);
  if (!checked.ok) return json(400, { error: "bad_request", message: checked.error });
  const started = performance.now();
  let out: RenderResult;
  try {
    out = await renderer.render(checked.request);
  } catch (e) {
    if (e instanceof FontError) return json(400, { error: "bad_font", message: e.message });
    throw e;
  }
  if ("timeout" in out) return json(504, { error: "timeout", limit: LIMITS.compile });
  if (!out.ok) return json(422, { error: "compile_failed", diagnostics: out.diagnostics });
  return {
    status: 200,
    headers: {
      "content-type": checked.request.format === "svg" ? "image/svg+xml" : "application/pdf",
      "x-render-pages": String(out.pages),
      "x-render-ms": String(Math.round(performance.now() - started)),
    },
    body: out.bytes,
  };
}

export function renderServer(renderer: Renderer): Server {
  return createServer(async (req, res) => {
    const send = (r: Answer) => {
      res.writeHead(r.status, r.headers);
      res.end(r.body);
    };
    if (req.method === "GET" && (req.url === "/ping" || req.url === "/health")) return send({ status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ ok: true }) });
    if (req.method !== "POST" || req.url !== "/render") return send({ status: 404, headers: { "content-type": "application/json" }, body: JSON.stringify({ error: "not_found" }) });
    send(await answer(renderer, await readBody(req)));
  });
}
