// Custom fonts for one render, gathered by the front door (Worker or Vercel function) before the compile.
// A request may link fonts (`{ url, sha256? }`) or send them (`{ base64 }`); an app's uploaded fonts are added to
// every render it makes. The compiler never reaches the network: the front door fetches, the compiler reads bytes.

import { base64Length, LIMITS, type FontFile } from "../container/protocol.ts";
import { sha256Hex, type Store } from "./apps.ts";

/** Hosts font links may point at, unless FONT_HOSTS lists others ("off" turns links off). */
export const DEFAULT_FONT_HOSTS = ["fonts.googleapis.com", "fonts.gstatic.com", "fonts.bunny.net", "cdn.jsdelivr.net"];

export const fontHosts = (env: string | undefined) =>
  env === undefined ? DEFAULT_FONT_HOSTS : env.trim() === "off" ? [] : env.split(",").map((h) => h.trim().toLowerCase()).filter(Boolean);

type Failure = { ok: false; status: number; error: string; message: string };
const fail = (status: number, error: string, message: string): Failure => ({ ok: false, status, error, message });

/** Fetched fonts and app uploads, kept for a day per instance, up to CACHE_BYTES of base64. */
const CACHE_BYTES = 64 * 1024 * 1024;
const CACHE_MS = 24 * 60 * 60 * 1000;
const cache = new Map<string, { base64: string; at: number }>();
let cached = 0;

function remember(key: string, base64: string) {
  const old = cache.get(key);
  if (old) {
    cache.delete(key);
    cached -= old.base64.length;
  }
  cache.set(key, { base64, at: Date.now() });
  cached += base64.length;
  for (const [k, v] of cache) {
    if (cached <= CACHE_BYTES) break;
    cache.delete(k);
    cached -= v.base64.length;
  }
}

function recall(key: string): string | null {
  const hit = cache.get(key);
  if (!hit) return null;
  cache.delete(key);
  if (Date.now() - hit.at > CACHE_MS) {
    cached -= hit.base64.length;
    return null;
  }
  cache.set(key, hit);
  return hit.base64;
}

const toBase64 = (bytes: Uint8Array) => {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

/** The URL if it may be fetched: https, no port, no credentials, on an allowed host. */
function allowed(raw: string, hosts: string[]): URL | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.port || url.username || url.password) return null;
  return hosts.includes(url.hostname.toLowerCase()) ? url : null;
}

/** Reads the response up to `limit` bytes, or null when it is larger. */
async function readLimited(res: Response, limit: number): Promise<Uint8Array | null> {
  if (Number(res.headers.get("content-length") ?? 0) > limit) return null;
  const reader = res.body?.getReader();
  if (!reader) return new Uint8Array();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) out.set(p, (at += p.length) - p.length);
  return out;
}

async function get(url: URL, limit: number, fetcher: typeof fetch): Promise<{ bytes: Uint8Array; type: string } | Failure> {
  let res: Response;
  try {
    // No redirects: a redirect could lead off the allowed hosts.
    res = await fetcher(url.href, { redirect: "manual", headers: { "user-agent": "PDFlare" } });
  } catch {
    return fail(502, "font_fetch_failed", `could not fetch ${url.href}`);
  }
  if (res.status !== 200) return fail(502, "font_fetch_failed", `${url.href} answered ${res.status}`);
  const bytes = await readLimited(res, limit);
  if (!bytes) return fail(413, "font_too_large", `${url.href} is over ${limit} bytes`);
  return { bytes, type: res.headers.get("content-type") ?? "" };
}

/** The font a link points at, or every font a linked stylesheet names. */
async function fetchLink(link: URL, hosts: string[], fetcher: typeof fetch): Promise<FontFile[] | Failure> {
  const got = await get(link, LIMITS.fontFile, fetcher);
  if ("ok" in got) return got;
  if (!/^text\/css\b/.test(got.type)) return [{ name: link.href, base64: toBase64(got.bytes) }];
  const css = new TextDecoder().decode(got.bytes);
  const files: FontFile[] = [];
  for (const [, src] of css.matchAll(/url\(\s*['"]?([^'")\s]+)['"]?\s*\)/g)) {
    const font = allowed(new URL(src, link).href, hosts);
    if (!font) return fail(400, "font_host_not_allowed", `${link.href} links a font outside ${hosts.join(", ")}`);
    const one = await get(font, LIMITS.fontFile, fetcher);
    if ("ok" in one) return one;
    files.push({ name: font.href, base64: toBase64(one.bytes) });
  }
  return files.length ? files : fail(400, "bad_request", `${link.href} is a stylesheet with no fonts in it`);
}

export interface FontContext {
  /** The calling app, for its uploaded fonts. */
  app: string;
  store: Store | null;
  hosts: string[];
  fetcher?: typeof fetch;
}

/**
 * The request with its font links and the app's uploads turned into `{ name, base64 }` files for the compiler.
 * A link to a stylesheet (such as Google Fonts' css2 links) brings every font its @font-face rules name.
 */
export async function resolveFonts(body: unknown, ctx: FontContext): Promise<{ ok: true; body: unknown } | Failure> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return { ok: true, body };
  const given = (body as { fonts?: unknown }).fonts ?? [];
  if (!Array.isArray(given)) return fail(400, "bad_request", "fonts must be a list");
  const uploads = ctx.store ? await ctx.store.fonts(ctx.app) : [];
  if (!given.length && !uploads.length) return { ok: true, body };

  const fetcher = ctx.fetcher ?? fetch;
  const out: FontFile[] = [];
  let total = 0;
  const add = (name: string, base64: string): Failure | null => {
    total += base64.length;
    if (out.length >= LIMITS.fonts) return fail(400, "bad_request", `at most ${LIMITS.fonts} fonts in one render, the app's uploads included`);
    if (total > base64Length(LIMITS.fontBytes)) return fail(413, "font_too_large", `fonts are over ${LIMITS.fontBytes} bytes together`);
    out.push({ name, base64 });
    return null;
  };

  for (const f of uploads) {
    let base64 = recall(`upload:${f.sha256}`);
    if (!base64) {
      const data = await ctx.store!.fontData(ctx.app, f.file);
      if (!data) continue;
      remember(`upload:${f.sha256}`, (base64 = toBase64(data)));
    }
    const err = add(f.file, base64);
    if (err) return err;
  }

  for (const [i, f] of given.entries()) {
    if (typeof f !== "object" || f === null) return fail(400, "bad_request", `fonts[${i}] must be { url } or { base64 }`);
    const { url, sha256, base64 } = f as { url?: unknown; sha256?: unknown; base64?: unknown };
    if (typeof base64 === "string") {
      const err = add(`fonts[${i}]`, base64);
      if (err) return err;
      continue;
    }
    if (typeof url !== "string") return fail(400, "bad_request", `fonts[${i}] must be { url } or { base64 }`);
    if (sha256 !== undefined && !(typeof sha256 === "string" && /^[0-9a-f]{64}$/.test(sha256))) return fail(400, "bad_request", `fonts[${i}].sha256 must be 64 lowercase hex characters`);
    if (!ctx.hosts.length) return fail(400, "font_links_off", "font links are turned off on this service; send the font as { base64 }");
    const link = allowed(url, ctx.hosts);
    if (!link) return fail(400, "font_host_not_allowed", `fonts[${i}]: links must be https on one of ${ctx.hosts.join(", ")}`);

    const key = `link:${link.href}`;
    const hit = recall(key);
    const files = hit ? (JSON.parse(hit) as FontFile[]) : await fetchLink(link, ctx.hosts, fetcher);
    if ("ok" in files) return files;
    if (typeof sha256 === "string") {
      if (files.length !== 1) return fail(400, "bad_request", `fonts[${i}].sha256 pins one font file, and ${link.href} has ${files.length}`);
      const actual = await sha256Hex(Uint8Array.from(atob(files[0].base64), (c) => c.charCodeAt(0)));
      if (actual !== sha256) return fail(400, "font_hash_mismatch", `${link.href} has sha256 ${actual}`);
    }
    if (!hit) remember(key, JSON.stringify(files));
    for (const file of files) {
      const err = add(file.name, file.base64);
      if (err) return err;
    }
  }
  return { ok: true, body: { ...body, fonts: out } };
}
