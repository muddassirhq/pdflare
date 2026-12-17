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
  /** Custom fonts in one render: links, inline files and the app's uploads together. */
  fonts: 20,
  /** Bytes of one font file as sent or fetched (TTF, OTF, TTC, WOFF or WOFF2). */
  fontFile: 8 * 1024 * 1024,
  /** Bytes of all custom font files in one render, before unpacking. */
  fontBytes: 24 * 1024 * 1024,
  /** Bytes of one font after a WOFF or WOFF2 file is unpacked. */
  fontUnpacked: 32 * 1024 * 1024,
} as const;

/** Base64 length of n bytes. */
export const base64Length = (n: number) => Math.ceil(n / 3) * 4;

/** A custom font file for one render. The front door turns font links and uploads into these. */
export interface FontFile {
  /** Where the font came from, for error messages. */
  name: string;
  base64: string;
}

export interface RenderRequest {
  /** Typst source of the main file. */
  main: string;
  /** Files the main file reads, by path inside the project: text as a string, bytes as `{ base64 }`. */
  files: Record<string, string | { base64: string }>;
  /** Read in Typst as `sys.inputs`. */
  inputs: Record<string, string>;
  format: "pdf" | "svg";
  pdf: { standard?: PdfStandard; timestamp?: number };
  fonts: FontFile[];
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
  const { main, files = {}, inputs = {}, format = "pdf", pdf = {}, fonts = [] } = body;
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
  if (!Array.isArray(fonts)) return { ok: false, error: "fonts must be a list" };
  if (fonts.length > LIMITS.fonts) return { ok: false, error: `at most ${LIMITS.fonts} fonts` };
  let fontBytes = 0;
  for (const [i, f] of fonts.entries()) {
    if (!isRecord(f) || typeof f.base64 !== "string") return { ok: false, error: `fonts[${i}] must be { url } or { base64 }` };
    if (f.base64.length > base64Length(LIMITS.fontFile)) return { ok: false, error: `fonts[${i}] is over ${LIMITS.fontFile} bytes` };
    fontBytes += f.base64.length;
  }
  if (fontBytes > base64Length(LIMITS.fontBytes)) return { ok: false, error: `fonts are over ${LIMITS.fontBytes} bytes together` };
  return {
    ok: true,
    request: {
      main,
      files: files as RenderRequest["files"],
      inputs: inputs as Record<string, string>,
      format,
      pdf: { standard: standard as PdfStandard | undefined, timestamp: timestamp as number | undefined },
      fonts: (fonts as Record<string, unknown>[]).map((f, i) => ({ name: typeof f.name === "string" ? f.name : `fonts[${i}]`, base64: f.base64 as string })),
    },
  };
}
