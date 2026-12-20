// Typed client for the PDFlare API. No dependencies: it uses the platform's fetch, so it runs on Node 18+,
// Bun, Deno, Cloudflare Workers and Vercel Functions.

export type PdfStandard = "1.7" | "2.0" | "a-2b" | "a-3b" | "a-3u" | "a-4";

/** Bytes of a file or font, or an already base64-encoded string wrapped as `{ base64 }`. */
export type Bytes = Uint8Array | ArrayBuffer | { base64: string };

/** A custom font for one render: an https link on an allowed host, or the font file itself. */
export type FontSource = { url: string; sha256?: string } | Bytes;

export interface RenderOptions {
  /** Typst source of the main file. */
  main: string;
  /** Files the main file reads, by path inside the project: text as a string, anything else as bytes. */
  files?: Record<string, string | Bytes>;
  /** Read in Typst as `sys.inputs`. Objects are sent as JSON strings. */
  inputs?: Record<string, string | number | boolean | object>;
  pdf?: { standard?: PdfStandard; timestamp?: number | Date };
  /** Fonts besides the built-in ones and the app's uploads. TTF, OTF, TTC, WOFF or WOFF2. */
  fonts?: FontSource[];
  signal?: AbortSignal;
}

export interface FontFamily {
  family: string;
  weights: number[];
  styles: ("normal" | "italic")[];
}

export interface Diagnostic {
  message: string;
  path?: string;
  range?: unknown;
  severity?: string;
}

export interface ClientOptions {
  /** Your deployment, such as https://pdflare.example.com */
  baseUrl: string;
  /** Milliseconds before a request is given up. Default 60000. */
  timeout?: number;
  fetch?: typeof fetch;
}

/** Any answer from PDFlare other than success. */
export class PDFlareError extends Error {
  /** HTTP status, or 0 when the request never got an answer. */
  readonly status: number;
  /** The API's error code, such as `unauthorized` or `compile_failed`. */
  readonly code: string;
  /** Typst messages when compilation failed. */
  readonly diagnostics: Diagnostic[];
  readonly body: unknown;

  constructor(status: number, code: string, message: string, diagnostics: Diagnostic[] = [], body?: unknown) {
    super(message);
    this.name = "PDFlareError";
    this.status = status;
    this.code = code;
    this.diagnostics = diagnostics;
    this.body = body;
  }
}

const CODES: Record<number, string> = {
  401: "unauthorized",
  404: "not_found",
  413: "too_large",
  415: "unsupported_media_type",
  422: "compile_failed",
  429: "limit_reached",
  502: "font_fetch_failed",
  504: "timeout",
};

export function toBase64(bytes: Uint8Array | ArrayBuffer): string {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = "";
  for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode(...u8.subarray(i, i + 0x8000));
  return btoa(bin);
}

const encode = (b: Bytes) => ("base64" in b && typeof b.base64 === "string" ? { base64: b.base64 } : { base64: toBase64(b as Uint8Array | ArrayBuffer) });

class Http {
  protected readonly base: string;
  private readonly timeout: number;
  private readonly fetcher: typeof fetch;

  constructor(options: ClientOptions, private readonly secret: string) {
    if (!options.baseUrl) throw new TypeError("baseUrl is required");
    this.base = options.baseUrl.replace(/\/+$/, "");
    this.timeout = options.timeout ?? 60_000;
    this.fetcher = options.fetch ?? globalThis.fetch.bind(globalThis);
  }

  protected async call(path: string, init: RequestInit = {}): Promise<Response> {
    const signals = [AbortSignal.timeout(this.timeout), init.signal].filter(Boolean) as AbortSignal[];
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${this.secret}`);
    let res: Response;
    try {
      res = await this.fetcher(this.base + path, { ...init, headers, signal: signals.length > 1 ? AbortSignal.any(signals) : signals[0] });
    } catch (e) {
      const name = (e as Error)?.name;
      throw new PDFlareError(0, name === "TimeoutError" ? "timeout" : name === "AbortError" ? "aborted" : "network", (e as Error)?.message ?? String(e));
    }
    if (!res.ok) throw await failure(res);
    return res;
  }

  protected async json<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await this.call(path, init);
    return (res.status === 204 ? undefined : await res.json()) as T;
  }
}

async function failure(res: Response): Promise<PDFlareError> {
  const text = await res.text().catch(() => "");
  let body: Record<string, unknown> | undefined;
  try {
    body = JSON.parse(text);
  } catch {}
  const code = typeof body?.error === "string" ? body.error : CODES[res.status] ?? `http_${res.status}`;
  const message = typeof body?.message === "string" ? body.message : text.slice(0, 300) || `PDFlare answered ${res.status}`;
  return new PDFlareError(res.status, code, message, Array.isArray(body?.diagnostics) ? (body.diagnostics as Diagnostic[]) : [], body ?? text);
}

/** Renders documents with an app's key. */
export class PDFlare extends Http {
  constructor(options: ClientOptions & { apiKey: string }) {
    if (!options.apiKey) throw new TypeError("apiKey is required");
    super(options, options.apiKey);
  }

  /** Render a PDF and get its bytes. */
  async render(options: RenderOptions): Promise<Uint8Array> {
    const res = await this.call("/v1/render", this.request(options, "pdf"));
    return new Uint8Array(await res.arrayBuffer());
  }

  /** Render an SVG and get its markup. */
  async renderSvg(options: Omit<RenderOptions, "pdf">): Promise<string> {
    const res = await this.call("/v1/render", this.request(options, "svg"));
    return res.text();
  }

  /** Fonts this app can use: built-in ones and its uploads. */
  async fonts(): Promise<FontFamily[]> {
    return (await this.json<{ fonts: FontFamily[] }>("/v1/fonts")).fonts;
  }

  private request(o: RenderOptions, format: "pdf" | "svg"): RequestInit {
    if (typeof o?.main !== "string" || !o.main.trim()) throw new TypeError("main must be the Typst source of the main file");
    const body: Record<string, unknown> = { main: o.main, format };
    if (o.files) body.files = Object.fromEntries(Object.entries(o.files).map(([p, c]) => [p, typeof c === "string" ? c : encode(c)]));
    if (o.inputs) body.inputs = Object.fromEntries(Object.entries(o.inputs).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]));
    if (o.pdf && format === "pdf") {
      const t = o.pdf.timestamp;
      body.pdf = { standard: o.pdf.standard, timestamp: t instanceof Date ? Math.floor(t.getTime() / 1000) : t };
    }
    if (o.fonts) body.fonts = o.fonts.map((f) => ("url" in f ? { url: f.url, ...(f.sha256 ? { sha256: f.sha256 } : {}) } : encode(f)));
    return { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: o.signal };
  }
}

export interface App {
  name: string;
  active: boolean;
  /** Renders allowed per calendar month (UTC). 0 means no cap. */
  monthlyLimit: number;
  createdAt: string;
  /** Renders this month. */
  used: number;
}

export interface AppFont {
  file: string;
  size: number;
  sha256: string;
  createdAt: string;
}

/** Manages apps, keys, usage and uploaded fonts with the deployment's admin password. */
export class PDFlareAdmin extends Http {
  constructor(options: ClientOptions & { password: string }) {
    if (!options.password) throw new TypeError("password is required");
    super(options, options.password);
  }

  async apps(): Promise<App[]> {
    return (await this.json<{ apps: App[] }>("/admin/api/apps")).apps;
  }

  /** Create an app. The key is shown only here; PDFlare keeps just its hash. */
  async createApp(name: string, options: { monthlyLimit?: number } = {}): Promise<{ app: App; key: string }> {
    return this.json("/admin/api/apps", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, ...options }) });
  }

  async app(name: string): Promise<App> {
    return (await this.json<{ app: App }>(`/admin/api/apps/${enc(name)}`)).app;
  }

  async updateApp(name: string, changes: { active?: boolean; monthlyLimit?: number }): Promise<App> {
    return (await this.json<{ app: App }>(`/admin/api/apps/${enc(name)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(changes) })).app;
  }

  async deleteApp(name: string): Promise<void> {
    await this.json(`/admin/api/apps/${enc(name)}`, { method: "DELETE" });
  }

  /** Replace an app's key. The old key stops working at once. */
  async rotateKey(name: string): Promise<{ app: App; key: string }> {
    return this.json(`/admin/api/apps/${enc(name)}/key`, { method: "POST" });
  }

  /** Renders per day for a month (YYYY-MM, default this month, UTC). */
  async usage(name: string, month?: string): Promise<{ name: string; month: string; total: number; days: Record<string, number> }> {
    return this.json(`/admin/api/apps/${enc(name)}/usage${month ? `?month=${enc(month)}` : ""}`);
  }

  async appFonts(name: string): Promise<AppFont[]> {
    return (await this.json<{ fonts: AppFont[] }>(`/admin/api/apps/${enc(name)}/fonts`)).fonts;
  }

  /** Upload a font for one app: TTF, OTF, TTC, WOFF or WOFF2, up to 1.9 MB. Same file name replaces it. */
  async uploadFont(name: string, file: string, data: Uint8Array | ArrayBuffer): Promise<AppFont> {
    const body = new Uint8Array(data instanceof Uint8Array ? data : new Uint8Array(data)) as Uint8Array<ArrayBuffer>;
    return (await this.json<{ font: AppFont }>(`/admin/api/apps/${enc(name)}/fonts/${enc(file)}`, { method: "PUT", headers: { "content-type": "application/octet-stream" }, body })).font;
  }

  async deleteFont(name: string, file: string): Promise<void> {
    await this.json(`/admin/api/apps/${enc(name)}/fonts/${enc(file)}`, { method: "DELETE" });
  }
}

const enc = encodeURIComponent;
