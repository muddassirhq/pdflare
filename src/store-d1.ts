// Store on Cloudflare D1. Tables come from migrations/0001_apps.sql.

import type { App, Store } from "./apps.ts";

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
      await db.prepare("DELETE FROM apps WHERE name = ?").bind(name).run();
    },
    async bump(name, day) {
      await db.prepare("INSERT INTO usage (app, day, count) VALUES (?, ?, 1) ON CONFLICT(app, day) DO UPDATE SET count = count + 1").bind(name, day).run();
    },
    async usage(name, month) {
      const rows = (await db.prepare("SELECT day, count FROM usage WHERE app = ? AND day LIKE ?").bind(name, `${month}-%`).all<{ day: string; count: number }>()).results;
      return Object.fromEntries(rows.map((r) => [r.day, r.count]));
    },
  };
}
