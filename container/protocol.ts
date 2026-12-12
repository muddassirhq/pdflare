// The render request, checked before anything reaches the compiler. One place for the rules, shared by the
// container server and the Worker front door.

export const PDF_STANDARDS = ["1.7", "2.0", "a-2b", "a-3b", "a-3u", "a-4"] as const;
export type PdfStandard = (typeof PDF_STANDARDS)[number];

export const LIMITS = {
  /** Bytes of the whole JSON body. */
  body: 10 * 1024 * 1024,
  files: 200,
  /** Milliseconds one compile may take before the compiler is restarted. */
  compile: 20_000,
} as const;

export interface RenderRequest {
  /** Typst source of the main file. */
  main: string;
  /** Files the main file reads, by path inside the project: text as a string, bytes as `{ base64 }`. */
  files: Record<string, string | { base64: string }>;
  /** Read in Typst as `sys.inputs`. */
  inputs: Record<string, string>;
  format: "pdf" | "svg";
  pdf: { standard?: PdfStandard; timestamp?: number };
}

export type Checked = { ok: true; request: RenderRequest } | { ok: false; error: string };

const PACKAGE_IMPORT = /#?(?:import|include)\s+"@[a-z]/;

/** A project path: no parent steps, no empty parts, no control characters. */
export function safePath(path: string): boolean {
  if (path.length === 0 || path.length > 200) return false;
  if (/[\u0000-\u001f\\]/.test(path)) return false;
  const parts = path.replace(/^\//, "").split("/");
  return parts.every((p) => p !== "" && p !== "." && p !== "..");
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function checkRequest(body: unknown): Checked {
  if (!isRecord(body)) return { ok: false, error: "body must be a JSON object" };
  const { main, files = {}, inputs = {}, format = "pdf", pdf = {} } = body;
  if (typeof main !== "string" || main.trim() === "") return { ok: false, error: "main must be the Typst source of the main file" };
  if (!isRecord(files)) return { ok: false, error: "files must be an object of path to content" };
  const entries = Object.entries(files);
  if (entries.length > LIMITS.files) return { ok: false, error: `at most ${LIMITS.files} files` };
  for (const [path, content] of entries) {
    if (!safePath(path)) return { ok: false, error: `file path not allowed: ${path}` };
    const text = typeof content === "string";
    if (!text && !(isRecord(content) && typeof content.base64 === "string")) return { ok: false, error: `file ${path} must be text or { base64 }` };
    if (text && path.endsWith(".typ") && PACKAGE_IMPORT.test(content)) return { ok: false, error: `file ${path} imports a Typst package; send its files instead` };
  }
  if (PACKAGE_IMPORT.test(main)) return { ok: false, error: "main imports a Typst package; send its files instead" };
  if (!isRecord(inputs) || !Object.values(inputs).every((v) => typeof v === "string")) return { ok: false, error: "inputs must be an object of strings" };
  if (format !== "pdf" && format !== "svg") return { ok: false, error: "format must be pdf or svg" };
  if (!isRecord(pdf)) return { ok: false, error: "pdf must be an object" };
  const { standard, timestamp } = pdf;
  if (standard !== undefined && !PDF_STANDARDS.includes(standard as PdfStandard)) return { ok: false, error: `pdf.standard must be one of ${PDF_STANDARDS.join(", ")}` };
  if (timestamp !== undefined && !(Number.isInteger(timestamp) && (timestamp as number) >= 0)) return { ok: false, error: "pdf.timestamp must be whole seconds since 1970" };
  return {
    ok: true,
    request: {
      main,
      files: files as RenderRequest["files"],
      inputs: inputs as Record<string, string>,
      format,
      pdf: { standard: standard as PdfStandard | undefined, timestamp: timestamp as number | undefined },
    },
  };
}
