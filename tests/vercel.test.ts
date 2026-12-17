// The Vercel front door with the real native compiler: the same key check and answers as the Worker.
import { createHash } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { handle } from "../api/index.ts";

const keys = JSON.stringify({ app: createHash("sha256").update("key-one").digest("hex") });
const post = (body: unknown, key = "key-one") =>
  handle(new Request("https://pdflare.example/v1/render", { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(body) }), keys);

beforeAll(() => {
  process.env.WORKSPACE = mkdtempSync(join(tmpdir(), "pdflare-"));
  process.env.FONT_DIRS = join(__dirname, "../.fonts");
});

describe("Vercel front door", () => {
  it("answers health without a key", async () => {
    expect((await handle(new Request("https://pdflare.example/health"), keys)).status).toBe(200);
  });

  it("serves Scalar docs and the OpenAPI document without a key", async () => {
    const docs = await handle(new Request("https://pdflare.example/docs"), keys);
    expect(docs.status).toBe(200);
    expect(docs.headers.get("content-type")).toContain("text/html");
    expect(await docs.text()).toContain("@scalar/api-reference");

    const spec = await handle(new Request("https://pdflare.example/openapi.json"), keys);
    expect(spec.status).toBe(200);
    expect((await spec.json()).openapi).toBe("3.1.0");
  });

  it("serves the product page at / without a key, and no admin link on it", async () => {
    const home = await handle(new Request("https://pdflare.example/"), keys);
    expect(home.status).toBe(200);
    expect(home.headers.get("content-type")).toContain("text/html");
    const html = await home.text();
    expect(html).toContain("<h1>");
    expect(html).toContain('href="/docs"');
    expect(html).not.toContain("/admin");
  });

  it("refuses a wrong key before compiling", async () => {
    expect((await post({ main: "= Hi" }, "key-two")).status).toBe(401);
  });

  it("renders a PDF for a valid key", async () => {
    const res = await post({ main: "= Hello\nYour first PDF." });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(new TextDecoder().decode(new Uint8Array(await res.arrayBuffer()).slice(0, 5))).toBe("%PDF-");
  }, 60_000);

  it("refuses a font link off the allowed hosts before fetching it", async () => {
    const res = await post({ main: "= Hi", fonts: [{ url: "https://evil.example/font.ttf" }] });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("font_host_not_allowed");
  });

  it("names a compile error with its diagnostics", async () => {
    const res = await post({ main: "#let x = " });
    expect(res.status).toBe(422);
    expect((await res.json()).error).toBe("compile_failed");
  }, 60_000);
});

describe("Vercel front door with the admin API", () => {
  it("counts each render and stops an app at its monthly cap", async () => {
    const { memoryStore } = await import("../src/store-memory.ts");
    const store = memoryStore();
    const admin = { password: "pw", store };
    const created = await handle(new Request("https://pdflare.example/admin/api/apps", { method: "POST", headers: { authorization: "Bearer pw", "content-type": "application/json" }, body: JSON.stringify({ name: "capped", monthlyLimit: 1 }) }), undefined, admin);
    const { key } = await created.json();
    const render = () => handle(new Request("https://pdflare.example/v1/render", { method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify({ main: "= Hi" }) }), undefined, admin);
    expect((await render()).status).toBe(200);
    const second = await render();
    expect(second.status).toBe(429);
    expect(await second.json()).toEqual({ error: "limit_reached", used: 1, limit: 1 });
  }, 60_000);
});
