import { describe, expect, it } from "vitest";
import { adminApi } from "../../../src/admin.ts";
import { memoryStore } from "../../../src/store-memory.ts";
import { checkRequest } from "../../../container/protocol.ts";
import { PDFlare, PDFlareAdmin, PDFlareError, toBase64 } from "../src/index.ts";

const BASE = "https://pdflare.example";

/** A fetch that records each request and answers with the given handler. */
function fake(handler: (req: Request) => Response | Promise<Response>) {
  const seen: Request[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    seen.push(req.clone());
    return handler(req);
  }) as typeof fetch;
  return { fn, seen };
}

describe("PDFlare", () => {
  it("sends a render the server accepts and returns the PDF bytes", async () => {
    const pdfBytes = new TextEncoder().encode("%PDF-1.7 test");
    const { fn, seen } = fake(() => new Response(pdfBytes, { headers: { "content-type": "application/pdf" } }));
    const client = new PDFlare({ baseUrl: `${BASE}/`, apiKey: "key-1", fetch: fn });
    const out = await client.render({
      main: '#import "data.typ": total\n= Invoice #sys.inputs.number',
      files: { "data.typ": "#let total = 10", "logo.png": new Uint8Array([137, 80, 78, 71]) },
      inputs: { number: "INV-1", items: [{ qty: 2 }], paid: false },
      pdf: { standard: "a-3b", timestamp: new Date("2026-12-20T00:00:00Z") },
      fonts: [{ base64: "AAEAAA==" }],
    });
    expect(new TextDecoder().decode(out)).toBe("%PDF-1.7 test");
    const req = seen[0];
    expect(req.url).toBe(`${BASE}/v1/render`);
    expect(req.method).toBe("POST");
    expect(req.headers.get("authorization")).toBe("Bearer key-1");
    const body = await req.json();
    expect(body.files["logo.png"]).toEqual({ base64: "iVBORw==" });
    expect(body.inputs).toEqual({ number: "INV-1", items: '[{"qty":2}]', paid: "false" });
    expect(body.pdf).toEqual({ standard: "a-3b", timestamp: 1797724800 });
    expect(checkRequest(body).ok).toBe(true);
  });

  it("sends font links as links and SVG renders as svg", async () => {
    const { fn, seen } = fake(() => new Response("<svg/>", { headers: { "content-type": "image/svg+xml" } }));
    const client = new PDFlare({ baseUrl: BASE, apiKey: "k", fetch: fn });
    const svg = await client.renderSvg({ main: "Hi", fonts: [{ url: "https://fonts.gstatic.com/a.woff2", sha256: "a".repeat(64) }, { url: "https://fonts.googleapis.com/css2?family=Geist" }] });
    expect(svg).toBe("<svg/>");
    const body = await seen[0].json();
    expect(body.format).toBe("svg");
    expect(body.pdf).toBeUndefined();
    expect(body.fonts).toEqual([{ url: "https://fonts.gstatic.com/a.woff2", sha256: "a".repeat(64) }, { url: "https://fonts.googleapis.com/css2?family=Geist" }]);
  });

  it("turns a failed compile into a PDFlareError with diagnostics", async () => {
    const { fn } = fake(() => Response.json({ error: "compile_failed", message: "unknown variable", diagnostics: [{ message: "unknown variable: x", severity: "error" }] }, { status: 422 }));
    const client = new PDFlare({ baseUrl: BASE, apiKey: "k", fetch: fn });
    const err = await client.render({ main: "#x" }).catch((e) => e);
    expect(err).toBeInstanceOf(PDFlareError);
    expect(err).toMatchObject({ status: 422, code: "compile_failed", message: "unknown variable" });
    expect(err.diagnostics[0].message).toBe("unknown variable: x");
  });

  it("names errors that come without a JSON body", async () => {
    const { fn } = fake(() => new Response("slow down", { status: 429 }));
    const err = await new PDFlare({ baseUrl: BASE, apiKey: "k", fetch: fn }).fonts().catch((e) => e);
    expect(err).toMatchObject({ status: 429, code: "limit_reached", message: "slow down" });
  });

  it("reports a network failure and a timeout with status 0", async () => {
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    expect(await new PDFlare({ baseUrl: BASE, apiKey: "k", fetch: down }).fonts().catch((e) => e)).toMatchObject({ status: 0, code: "network" });
    const hang = ((_: RequestInfo | URL, init?: RequestInit) =>
      new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)))) as typeof fetch;
    expect(await new PDFlare({ baseUrl: BASE, apiKey: "k", fetch: hang, timeout: 20 }).fonts().catch((e) => e)).toMatchObject({ status: 0, code: "timeout" });
  });

  it("refuses a missing key or an empty template before sending", async () => {
    expect(() => new PDFlare({ baseUrl: BASE, apiKey: "" })).toThrow(TypeError);
    const { fn, seen } = fake(() => new Response(""));
    await expect(new PDFlare({ baseUrl: BASE, apiKey: "k", fetch: fn }).render({ main: " " })).rejects.toThrow(TypeError);
    expect(seen).toHaveLength(0);
  });

  it("encodes large files to base64 correctly", () => {
    const big = new Uint8Array(100_000).map((_, i) => i % 256);
    expect(toBase64(big)).toBe(Buffer.from(big).toString("base64"));
  });
});

describe("PDFlareAdmin against the real admin API", () => {
  const PASSWORD = "admin-secret";
  const store = memoryStore();
  const server = ((input: RequestInfo | URL, init?: RequestInit) => adminApi(new Request(input, init), { password: PASSWORD, store })) as typeof fetch;
  const admin = new PDFlareAdmin({ baseUrl: BASE, password: PASSWORD, fetch: server });
  const ttf = new Uint8Array([0, 1, 0, 0, ...new Array(60).fill(7)]);

  it("creates, lists, updates and rotates an app", async () => {
    const created = await admin.createApp("invoices", { monthlyLimit: 500 });
    expect(created.key).toMatch(/\S{20,}/);
    expect(created.app).toMatchObject({ name: "invoices", active: true, monthlyLimit: 500, used: 0 });
    expect((await admin.apps()).map((a) => a.name)).toEqual(["invoices"]);
    expect(await admin.updateApp("invoices", { active: false })).toMatchObject({ active: false });
    const rotated = await admin.rotateKey("invoices");
    expect(rotated.key).not.toBe(created.key);
    expect(await admin.usage("invoices")).toMatchObject({ name: "invoices", total: 0 });
  });

  it("uploads, lists and deletes an app font", async () => {
    const font = await admin.uploadFont("invoices", "Brand-Regular.ttf", ttf);
    expect(font).toMatchObject({ file: "Brand-Regular.ttf", size: ttf.length });
    expect((await admin.appFonts("invoices")).map((f) => f.file)).toEqual(["Brand-Regular.ttf"]);
    await admin.deleteFont("invoices", "Brand-Regular.ttf");
    expect(await admin.appFonts("invoices")).toEqual([]);
  });

  it("raises the API's own error codes", async () => {
    expect(await admin.createApp("invoices").catch((e) => e)).toMatchObject({ status: 409, code: "exists" });
    expect(await admin.uploadFont("invoices", "notes.txt", ttf).catch((e) => e)).toMatchObject({ status: 400, code: "invalid_file" });
    const wrong = new PDFlareAdmin({ baseUrl: BASE, password: "nope", fetch: server });
    expect(await wrong.apps().catch((e) => e)).toMatchObject({ status: 401, code: "unauthorized" });
    await admin.deleteApp("invoices");
    expect(await admin.app("invoices").catch((e) => e)).toMatchObject({ status: 404 });
  });
});
