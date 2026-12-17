// Store on Cloudflare D1. Tables come from migrations/ (0001_apps.sql, 0002_fonts.sql).

import type { App, AppFont, Store } from "./apps.ts";

/** The part of D1's API this store uses. */
export interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  first<T = unknown>(): Promise<T | null>;
  all<T = unknown>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}
export interface D1Like {
  prepare(query: string): D1Statement;
}

interface Row {
  name: string;
  key_hash: string;
  active: number;
  monthly_limit: number;
  created_at: string;
}

const toApp = (r: Row): App => ({ name: r.name, keyHash: r.key_hash, active: r.active === 1, monthlyLimit: r.monthly_limit, createdAt: r.created_at });

export function d1Store(db: D1Like): Store {
  const one = async (sql: string, ...values: unknown[]) => {
    const r = await db.prepare(sql).bind(...values).first<Row>();
    return r ? toApp(r) : null;
  };
  return {
    async list() {
      return (await db.prepare("SELECT * FROM apps ORDER BY name").all<Row>()).results.map(toApp);
    },
    get: (name) => one("SELECT * FROM apps WHERE name = ?", name),
    byKeyHash: (hash) => one("SELECT * FROM apps WHERE key_hash = ?", hash),
    async put(app) {
      await db
        .prepare(
          "INSERT INTO apps (name, key_hash, active, monthly_limit, created_at) VALUES (?, ?, ?, ?, ?) " +
            "ON CONFLICT(name) DO UPDATE SET key_hash = excluded.key_hash, active = excluded.active, monthly_limit = excluded.monthly_limit",
        )
        .bind(app.name, app.keyHash, app.active ? 1 : 0, app.monthlyLimit, app.createdAt)
        .run();
    },
    async remove(name) {
      await db.prepare("DELETE FROM usage WHERE app = ?").bind(name).run();
      await db.prepare("DELETE FROM fonts WHERE app = ?").bind(name).run();
      await db.prepare("DELETE FROM apps WHERE name = ?").bind(name).run();
    },
    async bump(name, day) {
      await db.prepare("INSERT INTO usage (app, day, count) VALUES (?, ?, 1) ON CONFLICT(app, day) DO UPDATE SET count = count + 1").bind(name, day).run();
    },
    async usage(name, month) {
      const rows = (await db.prepare("SELECT day, count FROM usage WHERE app = ? AND day LIKE ?").bind(name, `${month}-%`).all<{ day: string; count: number }>()).results;
      return Object.fromEntries(rows.map((r) => [r.day, r.count]));
    },
    async fonts(name) {
      const rows = (await db.prepare("SELECT file, size, sha256, created_at FROM fonts WHERE app = ? ORDER BY file").bind(name).all<{ file: string; size: number; sha256: string; created_at: string }>()).results;
      return rows.map((r): AppFont => ({ file: r.file, size: r.size, sha256: r.sha256, createdAt: r.created_at }));
    },
    async fontData(name, file) {
      const r = await db.prepare("SELECT data FROM fonts WHERE app = ? AND file = ?").bind(name, file).first<{ data: ArrayBuffer | number[] }>();
      return r ? new Uint8Array(r.data) : null;
    },
    async putFont(name, font, data) {
      await db
        .prepare(
          "INSERT INTO fonts (app, file, size, sha256, created_at, data) VALUES (?, ?, ?, ?, ?, ?) " +
            "ON CONFLICT(app, file) DO UPDATE SET size = excluded.size, sha256 = excluded.sha256, created_at = excluded.created_at, data = excluded.data",
        )
        .bind(name, font.file, font.size, font.sha256, font.createdAt, data.slice().buffer)
        .run();
    },
    async removeFont(name, file) {
      await db.prepare("DELETE FROM fonts WHERE app = ? AND file = ?").bind(name, file).run();
    },
  };
}
