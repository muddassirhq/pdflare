// Custom fonts: links and uploads gathered by the front door, WOFF and WOFF2 unpacked, and the font in the PDF.
import { copyFileSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import compressWoff2 from "wawoff2/compress.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { toSfnt } from "../container/fonts.ts";
import { answerBody, Renderer } from "../container/server.ts";
import { sha256Hex } from "../src/apps.ts";
import { fontHosts, resolveFonts } from "../src/fonts.ts";
import { memoryStore } from "../src/store-memory.ts";

const ttf = readFileSync(join(__dirname, "../.fonts/IBMPlexSans-400.ttf"));
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");

/** A WOFF 1.0 file made from a TTF, each table deflated, as a font tool would write it. */
function woff(sfnt: Buffer): Buffer {
  const n = sfnt.readUInt16BE(4);
  const tables = Array.from({ length: n }, (_, i) => {
    const d = 12 + i * 16;
    const [tag, sum, offset, length] = [0, 4, 8, 12].map((x) => sfnt.readUInt32BE(d + x));
    const orig = sfnt.subarray(offset, offset + length);
    const comp = deflateSync(orig);
    return { tag, sum, orig, data: comp.length < orig.length ? comp : orig };
  });
  const head = Buffer.alloc(44 + 20 * n);
  const parts: Buffer[] = [head];
  let at = head.length;
  tables.forEach((t, i) => {
    const d = 44 + i * 20;
    head.writeUInt32BE(t.tag, d);
    head.writeUInt32BE(at, d + 4);
    head.writeUInt32BE(t.data.length, d + 8);
    head.writeUInt32BE(t.orig.length, d + 12);
    head.writeUInt32BE(t.sum, d + 16);
    const pad = (4 - (t.data.length % 4)) % 4;
    parts.push(t.data, Buffer.alloc(pad));
    at += t.data.length + pad;
  });
  head.write("wOFF", 0, "latin1");
  head.writeUInt32BE(sfnt.readUInt32BE(0), 4);
  head.writeUInt32BE(at, 8);
  head.writeUInt16BE(n, 12);
  head.writeUInt32BE(sfnt.length, 16);
  return Buffer.concat(parts);
}

describe("font files", () => {
  it("passes TTF through and unpacks WOFF and WOFF2", async () => {
    expect(await toSfnt("a", ttf)).toBe(ttf);
    const fromWoff = await toSfnt("b", woff(ttf));
    expect(fromWoff.readUInt32BE(0)).toBe(0x00010000);
    expect(fromWoff.readUInt16BE(4)).toBe(ttf.readUInt16BE(4));
    const fromWoff2 = await toSfnt("c", Buffer.from(await compressWoff2(ttf)));
    expect(fromWoff2.readUInt32BE(0)).toBe(0x00010000);
  });

  it("refuses files that are not fonts, and ones that claim to unpack too large", async () => {
    await expect(toSfnt("notes.txt", Buffer.from("hello, this is not a font file at all"))).rejects.toThrow("font notes.txt: not a TTF");
    const bomb = woff(ttf);
    bomb.writeUInt32BE(0xffffffff, 16);
    await expect(toSfnt("bomb.woff", bomb)).rejects.toThrow("unpacks to more than");
  });
});

describe("render with a custom font", () => {
  let renderer: Renderer;
  beforeAll(async () => {
    // Built-in fonts without IBM Plex Sans, so the PDF can only hold it if the sent font reached the compiler.
    const builtIn = mkdtempSync(join(tmpdir(), "fonts-"));
    copyFileSync(join(__dirname, "../.fonts/Geist-400.ttf"), join(builtIn, "Geist-400.ttf"));
    renderer = new Renderer({ workspace: mkdtempSync(join(tmpdir(), "render-")), fontDirs: [builtIn], timeoutMs: 10_000 });
    await renderer.start();
  }, 60_000);
  afterAll(() => renderer.close());

  const main = '#set text(font: "IBM Plex Sans")\nInvoice #text(font: "Geist")[total]';
  const pdfText = (body: string | Uint8Array) => Buffer.from(body as Uint8Array).toString("latin1");

  it.each([
    ["TTF", () => ttf],
    ["WOFF", () => woff(ttf)],
    ["WOFF2", async () => Buffer.from(await compressWoff2(ttf))],
  ])("embeds a font sent as %s", async (_kind, make) => {
    const out = await answerBody(renderer, { main, fonts: [{ name: "plex", base64: b64(await make()) }] });
    expect(out.status).toBe(200);
    expect(pdfText(out.body)).toContain("IBMPlexSans");
    expect(pdfText(out.body)).toContain("Geist");
  }, 30_000);

  it("leaves it out when the request sends no font", async () => {
    const out = await answerBody(renderer, { main });
    expect(out.status).toBe(200);
    expect(pdfText(out.body)).not.toContain("IBMPlexSans");
  });

  it("answers 400 for a file that is not a font", async () => {
    const out = await answerBody(renderer, { main, fonts: [{ name: "logo.png", base64: b64(Buffer.from("PNG pretending to be a font file")) }] });
    expect(out.status).toBe(400);
    expect(JSON.parse(String(out.body))).toMatchObject({ error: "bad_font", message: expect.stringContaining("logo.png") });
  });
});

describe("font links and uploads", () => {
  const hosts = fontHosts(undefined);
  const css = "@font-face { font-family: 'Plex'; src: url(https://fonts.gstatic.com/s/plex/a.ttf) format('truetype'); }";
  const served: Record<string, { body: Uint8Array | string; type: string }> = {
    "https://fonts.gstatic.com/s/plex/a.ttf": { body: ttf, type: "font/ttf" },
    "https://fonts.googleapis.com/css2?family=Plex": { body: css, type: "text/css; charset=utf-8" },
    "https://fonts.googleapis.com/css2?family=Away": { body: "src: url(https://evil.example/x.ttf)", type: "text/css" },
  };
  const fetched: string[] = [];
  const fetcher = (async (url: string) => {
    fetched.push(url);
    const hit = served[url];
    return hit ? new Response(hit.body as BodyInit, { headers: { "content-type": hit.type } }) : new Response("missing", { status: 404 });
  }) as typeof fetch;
  const resolve = (fonts: unknown, store = memoryStore(), app = "shop") => resolveFonts({ main: "x", fonts }, { app, store, hosts, fetcher });

  it("fetches a linked font once and keeps it", async () => {
    const url = "https://fonts.gstatic.com/s/plex/a.ttf";
    const r = await resolve([{ url, sha256: await sha256Hex(new Uint8Array(ttf)) }]);
    expect(r).toEqual({ ok: true, body: { main: "x", fonts: [{ name: url, base64: b64(ttf) }] } });
    await resolve([{ url }]);
    expect(fetched.filter((u) => u === url)).toHaveLength(1);
  });

  it("brings every font a stylesheet names", async () => {
    const r = await resolve([{ url: "https://fonts.googleapis.com/css2?family=Plex" }]);
    expect(r.ok && (r.body as { fonts: unknown[] }).fonts).toEqual([{ name: "https://fonts.gstatic.com/s/plex/a.ttf", base64: b64(ttf) }]);
  });

  it.each([
    [[{ url: "http://fonts.gstatic.com/s/plex/a.ttf" }], "font_host_not_allowed"],
    [[{ url: "https://evil.example/a.ttf" }], "font_host_not_allowed"],
    [[{ url: "https://fonts.gstatic.com:8443/a.ttf" }], "font_host_not_allowed"],
    [[{ url: "https://fonts.googleapis.com/css2?family=Away" }], "font_host_not_allowed"],
    [[{ url: "https://fonts.gstatic.com/s/none.ttf" }], "font_fetch_failed"],
    [[{ url: "https://fonts.gstatic.com/s/plex/a.ttf", sha256: "0".repeat(64) }], "font_hash_mismatch"],
    [[{ url: "https://fonts.gstatic.com/s/plex/a.ttf", sha256: "ABC" }], "bad_request"],
    [{}, "bad_request"],
  ])("refuses %j", async (fonts, error) => {
    const r = await resolve(fonts);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toBe(error);
  });

  it("turns links off with FONT_HOSTS=off", async () => {
    expect(fontHosts("off")).toEqual([]);
    expect(fontHosts("a.example, B.example")).toEqual(["a.example", "b.example"]);
    const r = await resolveFonts({ main: "x", fonts: [{ url: "https://fonts.gstatic.com/s/plex/a.ttf" }] }, { app: "shop", store: null, hosts: [], fetcher });
    expect(!r.ok && r.error).toBe("font_links_off");
  });

  it("adds the app's uploaded fonts to every render, and leaves other requests as they are", async () => {
    const store = memoryStore();
    const data = new Uint8Array(ttf);
    await store.putFont("brand", { file: "Plex.ttf", size: data.length, sha256: await sha256Hex(data), createdAt: "2026-12-16T00:00:00Z" }, data);
    const r = await resolve(undefined, store, "brand");
    expect(r.ok && (r.body as { fonts: unknown[] }).fonts).toEqual([{ name: "Plex.ttf", base64: b64(ttf) }]);
    const plain = { main: "x" };
    expect(await resolveFonts(plain, { app: "other", store, hosts, fetcher })).toEqual({ ok: true, body: plain });
  });
});
