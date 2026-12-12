// The container's HTTP server. The Worker front door has already checked the caller's key; this server checks the
// request itself and compiles it.

import { createServer, type IncomingMessage, type Server } from "node:http";
import { Worker } from "node:worker_threads";
import type { Job, Outcome } from "./compile.ts";
import { checkRequest, LIMITS, type RenderRequest } from "./protocol.ts";

export interface RendererOptions {
  /** An empty folder: the only place a template can read from, besides the files it is sent. */
  workspace: string;
  fontDirs: string[];
  timeoutMs?: number;
}

export type RenderResult = Outcome | { ok: false; timeout: true };

/** Holds the compile thread, runs one job at a time, and replaces the thread after a time-out. */
export class Renderer {
  private worker: Worker | null = null;
  private ready: Promise<void> = Promise.resolve();
  private tail: Promise<unknown> = Promise.resolve();
  private next = 1;
  private readonly options: RendererOptions;

  constructor(options: RendererOptions) {
    this.options = options;
  }

  start(): Promise<void> {
    const worker = new Worker(new URL("./compile.ts", import.meta.url), { workerData: { workspace: this.options.workspace, fontDirs: this.options.fontDirs } });
    this.worker = worker;
    this.ready = new Promise((resolve, reject) => {
      worker.once("message", () => resolve());
      worker.once("error", reject);
    });
    return this.ready;
  }

  render(request: RenderRequest): Promise<RenderResult> {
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

  async close(): Promise<void> {
    await this.worker?.terminate();
    this.worker = null;
  }
}

async function readBody(req: IncomingMessage): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > LIMITS.body) return null;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

/** A checked and compiled answer to one render request body, for any HTTP front end. */
export async function answer(renderer: Renderer, raw: Buffer | null): Promise<{ status: number; headers: Record<string, string>; body: string | Uint8Array }> {
  const json = (status: number, body: unknown) => ({ status, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!raw) return json(413, { error: "too_large", limit: LIMITS.body });
  let body: unknown;
  try {
    body = JSON.parse(raw.toString("utf8"));
  } catch {
    return json(400, { error: "bad_request", message: "body is not JSON" });
  }
  const checked = checkRequest(body);
  if (!checked.ok) return json(400, { error: "bad_request", message: checked.error });
  const started = performance.now();
  const out = await renderer.render(checked.request);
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
    const send = (r: { status: number; headers: Record<string, string>; body: string | Uint8Array }) => {
      res.writeHead(r.status, r.headers);
      res.end(r.body);
    };
    if (req.method === "GET" && (req.url === "/ping" || req.url === "/health")) return send({ status: 200, headers: { "content-type": "application/json" }, body: JSON.stringify({ ok: true }) });
    if (req.method !== "POST" || req.url !== "/render") return send({ status: 404, headers: { "content-type": "application/json" }, body: JSON.stringify({ error: "not_found" }) });
    send(await answer(renderer, await readBody(req)));
  });
}
