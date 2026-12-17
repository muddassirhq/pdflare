// Runs in a worker thread: one Typst compiler, loaded once with the fonts, compiling one request at a time.
// A render with custom fonts gets its own thread, since the compiler takes fonts only when it is created.
// The server ends this thread when a compile runs too long, which is the only way to stop a Typst loop.

import { join } from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { NodeCompiler } from "@myriaddreamin/typst-ts-node-compiler";
import type { RenderRequest } from "./protocol.ts";

export interface Diagnostic {
  message: string;
  path: string | null;
  range: string | null;
  severity: string;
}

export interface Job {
  id: number;
  request: RenderRequest;
}

export type Outcome = { id: number; ok: true; bytes: Uint8Array; pages: number } | { id: number; ok: false; diagnostics: Diagnostic[] };

const { workspace, fontDirs, fontBlobs = [] } = workerData as { workspace: string; fontDirs: string[]; fontBlobs?: Uint8Array[] };
// Memory fonts go first: the compiler refuses them after it has searched the font folders.
const compiler = NodeCompiler.create({ workspace, fontArgs: [...(fontBlobs.length ? [{ fontBlobs: fontBlobs.map((b) => Buffer.from(b)) }] : []), { fontPaths: fontDirs }] });

/** Paths in a diagnostic are shown as project paths, without the container's own folder. */
function diagnostics(raw: unknown[]): Diagnostic[] {
  return raw.map((d) => {
    const x = d as Record<string, unknown>;
    const path = typeof x.path === "string" ? x.path.replace(workspace, "").replace(/^\/__main__\.typ$/, "main") : null;
    return { message: String(x.message ?? ""), path, range: typeof x.range === "string" ? x.range : null, severity: x.severity === 1 || x.severity === "error" ? "error" : "warning" };
  });
}

function run({ id, request }: Job): Outcome {
  compiler.resetShadow();
  for (const [path, content] of Object.entries(request.files)) {
    compiler.mapShadow(join(workspace, path), typeof content === "string" ? Buffer.from(content) : Buffer.from(content.base64, "base64"));
  }
  const result = compiler.compile({ mainFileContent: request.main, inputs: request.inputs });
  const doc = result.result;
  if (result.hasError() || !doc) {
    const error = result.takeError();
    return { id, ok: false, diagnostics: error ? diagnostics(compiler.fetchDiagnostics(error)) : [{ message: "no output", path: null, range: null, severity: "error" }] };
  }
  const bytes = request.format === "svg" ? Buffer.from(compiler.svg(doc)) : compiler.pdf(doc, { pdfStandard: request.pdf.standard, creationTimestamp: request.pdf.timestamp });
  compiler.evictCache(30);
  return { id, ok: true, bytes: new Uint8Array(bytes), pages: doc.numOfPages };
}

parentPort?.on("message", (job: Job) => {
  try {
    parentPort?.postMessage(run(job));
  } catch (e) {
    parentPort?.postMessage({ id: job.id, ok: false, diagnostics: [{ message: e instanceof Error ? e.message : String(e), path: null, range: null, severity: "error" }] } satisfies Outcome);
  }
});
parentPort?.postMessage({ ready: true });
