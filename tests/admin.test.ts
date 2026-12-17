import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { adminApi, adminPage } from "../src/admin.ts";
import { identify, type Store } from "../src/apps.ts";
import { d1Store, type D1Like, type D1Statement } from "../src/store-d1.ts";
import { memoryStore } from "../src/store-memory.ts";
import { upstashStore } from "../src/store-upstash.ts";

const PASSWORD = "admin-secret";
const upload = (store: Store, path: string, data: Uint8Array, method = "PUT") =>
  adminApi(new Request(`https://pdflare.example/admin/api/${path}`, { method, headers: { authorization: `Bearer ${PASSWORD}` }, body: data }), { password: PASSWORD, store });
const fontBytes = readFileSync(new URL("../.fonts/IBMPlexSans-400.ttf", import.meta.url));

const call = (store: Store | null, path: string, method = "GET", body?: unknown, password = PASSWORD) =>
  adminApi(
    new Request(`https://pdflare.example/admin/api/${path}`, { method, headers: { authorization: `Bearer ${password}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }),
    { password: PASSWORD, store },
  );

/** Redis commands the Upstash store sends, answered in memory like the REST API. */
function fakeUpstash(): typeof fetch {
  const strings = new Map<string, string>();
  const sets = new Map<string, Set<string>>();
  const hashes = new Map<string, Map<string, string>>();
  const run = ([cmd, ...a]: string[]): unknown => {
    switch (cmd) {
      case "GET": return strings.get(a[0]) ?? null;
      case "MGET": return a.map((k) => strings.get(k) ?? null);
      case "SET": strings.set(a[0], a[1]); return "OK";
      case "DEL": return a.filter((k) => strings.delete(k) || hashes.delete(k)).length;
      case "SADD": sets.set(a[0], (sets.get(a[0]) ?? new Set()).add(a[1])); return 1;
      case "SREM": return sets.get(a[0])?.delete(a[1]) ? 1 : 0;
      case "SMEMBERS": return [...(sets.get(a[0]) ?? [])];
      case "HINCRBY": { const h = hashes.get(a[0]) ?? new Map(); h.set(a[1], String(Number(h.get(a[1]) ?? 0) + Number(a[2]))); hashes.set(a[0], h); return Number(h.get(a[1])); }
      case "HSET": { const h = hashes.get(a[0]) ?? new Map(); h.set(a[1], a[2]); hashes.set(a[0], h); return 1; }
      case "HDEL": return hashes.get(a[0])?.delete(a[1]) ? 1 : 0;
      case "HKEYS": return [...(hashes.get(a[0])?.keys() ?? [])];
      case "HGETALL": return [...(hashes.get(a[0]) ?? [])].flatMap(([f, v]) => [f, v]);
      default: throw new Error(`unexpected ${cmd}`);
    }
  };
  return (async (_url: string, init: RequestInit) => new Response(JSON.stringify({ result: run(JSON.parse(String(init.body)).map(String)) }))) as typeof fetch;
}

/** D1's statement API over node:sqlite, with the real migration. */
function sqliteD1(): D1Like {
  const db = new DatabaseSync(":memory:");
  for (const m of ["0001_apps.sql", "0002_fonts.sql"]) db.exec(readFileSync(new URL(`../migrations/${m}`, import.meta.url), "utf8"));
  // D1 takes an ArrayBuffer for a BLOB; node:sqlite takes a typed array.
  const statement = (sql: string, values: unknown[] = []): D1Statement => ({
    bind: (...v) => statement(sql, v.map((x) => (x instanceof ArrayBuffer ? new Uint8Array(x) : x))),
    first: async <T>() => (db.prepare(sql).get(...(values as never[])) as T) ?? null,
    all: async <T>() => ({ results: db.prepare(sql).all(...(values as never[])) as T[] }),
    run: async () => db.prepare(sql).run(...(values as never[])),
  });
  return { prepare: (sql) => statement(sql) };
}

const stores: [string, () => Store][] = [
  ["memory", memoryStore],
  ["Upstash", () => upstashStore("https://redis.example", "token", fakeUpstash())],
  ["D1", () => d1Store(sqliteD1())],
];

describe.each(stores)("admin API on %s", (_name, make) => {
  it("adds an app, shows its key once, and lets that key in", async () => {
    const store = make();
    const res = await call(store, "apps", "POST", { name: "billing", monthlyLimit: 2 });
    expect(res.status).toBe(201);
    const { key, app } = await res.json();
    expect(key).toMatch(/^pf_[\w-]{43}$/);
    expect(app).toMatchObject({ name: "billing", active: true, monthlyLimit: 2, used: 0 });
    expect(JSON.stringify(await (await call(store, "apps")).json())).not.toContain(key);
    expect(await identify(`Bearer ${key}`, undefined, store)).toEqual({ client: "billing", limit: 2 });
    expect((await call(store, "apps", "POST", { name: "billing" })).status).toBe(409);
  });

  it("pauses, caps, rotates and deletes", async () => {
    const store = make();
    const { key } = await (await call(store, "apps", "POST", { name: "crm" })).json();
    await call(store, "apps/crm", "PATCH", { active: false });
    expect(await identify(`Bearer ${key}`, undefined, store)).toBeNull();
    await call(store, "apps/crm", "PATCH", { active: true, monthlyLimit: 5 });
    expect(await identify(`Bearer ${key}`, undefined, store)).toEqual({ client: "crm", limit: 5 });

    const rotated = await (await call(store, "apps/crm/key", "POST")).json();
    expect(await identify(`Bearer ${key}`, undefined, store)).toBeNull();
    expect(await identify(`Bearer ${rotated.key}`, undefined, store)).toEqual({ client: "crm", limit: 5 });

    expect((await call(store, "apps/crm", "DELETE")).status).toBe(204);
    expect(await identify(`Bearer ${rotated.key}`, undefined, store)).toBeNull();
    expect((await call(store, "apps/crm")).status).toBe(404);
  });

  it("counts renders per day and per month", async () => {
    const store = make();
    await call(store, "apps", "POST", { name: "shop" });
    await store.bump("shop", "2026-12-01");
    await store.bump("shop", "2026-12-01");
    await store.bump("shop", "2026-12-02");
    await store.bump("shop", "2026-11-30");
    const u = await (await call(store, "apps/shop/usage?month=2026-12")).json();
    expect(u).toEqual({ name: "shop", month: "2026-12", total: 3, days: { "2026-12-01": 2, "2026-12-02": 1 } });
  });

  it("uploads, lists, replaces and removes an app's fonts", async () => {
    const store = make();
    await call(store, "apps", "POST", { name: "brand" });
    const res = await upload(store, "apps/brand/fonts/Plex.ttf", fontBytes);
    expect(res.status).toBe(201);
    const { font } = await res.json();
    expect(font).toMatchObject({ file: "Plex.ttf", size: fontBytes.length, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(await store.fontData("brand", "Plex.ttf")).toEqual(new Uint8Array(fontBytes));
    const again = await (await upload(store, "apps/brand/fonts/Plex.ttf", fontBytes)).json();
    expect(again.font).toMatchObject({ file: "Plex.ttf", sha256: font.sha256 });
    expect((await (await call(store, "apps/brand/fonts")).json()).fonts).toEqual([again.font]);

    expect((await upload(store, "apps/brand/fonts/notes.txt", fontBytes)).status).toBe(400);
    expect((await upload(store, "apps/brand/fonts/Fake.ttf", new TextEncoder().encode("not a font at all"))).status).toBe(400);
    expect((await upload(store, "apps/nobody/fonts/Plex.ttf", fontBytes)).status).toBe(404);

    expect((await call(store, "apps/brand/fonts/Plex.ttf", "DELETE")).status).toBe(204);
    expect(await store.fonts("brand")).toEqual([]);
    await upload(store, "apps/brand/fonts/Plex.ttf", fontBytes);
    await call(store, "apps/brand", "DELETE");
    expect(await store.fonts("brand")).toEqual([]);
    expect(await store.fontData("brand", "Plex.ttf")).toBeNull();
  });
});

describe("admin access", () => {
  it("is off without a password, and refuses a wrong one", async () => {
    const store = memoryStore();
    const off = await adminApi(new Request("https://pdflare.example/admin/api/apps", { headers: { authorization: "Bearer x" } }), { store });
    expect(off.status).toBe(404);
    expect((await adminPage({ store })).status).toBe(404);
    expect((await call(store, "apps", "GET", undefined, "wrong")).status).toBe(401);
  });

  it("serves the page unless it is turned off, and says when no store is connected", async () => {
    expect((await adminPage({ password: PASSWORD, store: null })).status).toBe(200);
    expect((await adminPage({ password: PASSWORD, store: null, ui: "off" })).status).toBe(404);
    expect((await call(null, "apps")).status).toBe(503);
  });

  it("refuses a font over the upload size", async () => {
    const store = memoryStore();
    await call(store, "apps", "POST", { name: "big" });
    const big = new Uint8Array(1_900_001);
    big.set([0, 1, 0, 0]);
    expect((await upload(store, "apps/big/fonts/Big.ttf", big)).status).toBe(413);
  });

  it("checks names and caps", async () => {
    const store = memoryStore();
    expect((await call(store, "apps", "POST", { name: "Bad Name" })).status).toBe(400);
    expect((await call(store, "apps", "POST", { name: "ok", monthlyLimit: -1 })).status).toBe(400);
  });

  it("still takes the keys in RENDER_KEYS", async () => {
    const { createHash } = await import("node:crypto");
    const keys = JSON.stringify({ legacy: createHash("sha256").update("old-key").digest("hex") });
    expect(await identify("Bearer old-key", keys, memoryStore())).toEqual({ client: "legacy", limit: 0 });
  });
});
