// Store on Upstash Redis over its REST API (Vercel: Storage, Upstash Redis). No client library needed.
//   app:<name>      JSON of the app
//   apps            set of app names
//   keyhash:<hash>  app name
//   use:<name>      hash of "YYYY-MM-DD" to render count
//   fonts:<name>    hash of font file name to JSON of the font
//   font:<name>:<file>  the font file, base64

import type { App, AppFont, Store } from "./apps.ts";

export function upstashStore(url: string, token: string, fetcher: typeof fetch = fetch): Store {
  const call = async (...command: (string | number)[]): Promise<any> => {
    const res = await fetcher(url, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(command) });
    const body = (await res.json().catch(() => ({}))) as { result?: unknown; error?: string };
    if (!res.ok || body.error) throw new Error(`Upstash ${command[0]} failed: ${body.error ?? res.status}`);
    return body.result;
  };
  const get = async (name: string): Promise<App | null> => {
    const raw = await call("GET", `app:${name}`);
    return raw ? (JSON.parse(raw) as App) : null;
  };
  return {
    async list() {
      const names: string[] = await call("SMEMBERS", "apps");
      if (!names.length) return [];
      const raws: (string | null)[] = await call("MGET", ...names.map((n) => `app:${n}`));
      return raws.filter((r): r is string => !!r).map((r) => JSON.parse(r) as App);
    },
    get,
    async byKeyHash(hash) {
      const name: string | null = await call("GET", `keyhash:${hash}`);
      return name ? get(name) : null;
    },
    async put(app, previousKeyHash) {
      if (previousKeyHash && previousKeyHash !== app.keyHash) await call("DEL", `keyhash:${previousKeyHash}`);
      await call("SET", `app:${app.name}`, JSON.stringify(app));
      await call("SET", `keyhash:${app.keyHash}`, app.name);
      await call("SADD", "apps", app.name);
    },
    async remove(name) {
      const app = await get(name);
      if (app) await call("DEL", `keyhash:${app.keyHash}`);
      const files: string[] = await call("HKEYS", `fonts:${name}`);
      await call("DEL", `app:${name}`, `use:${name}`, `fonts:${name}`, ...files.map((f) => `font:${name}:${f}`));
      await call("SREM", "apps", name);
    },
    async bump(name, day) {
      await call("HINCRBY", `use:${name}`, day, 1);
    },
    async usage(name, month) {
      const flat: string[] = await call("HGETALL", `use:${name}`);
      const out: Record<string, number> = {};
      for (let i = 0; i + 1 < flat.length; i += 2) if (flat[i].startsWith(month + "-")) out[flat[i]] = Number(flat[i + 1]);
      return out;
    },
    async fonts(name) {
      const flat: string[] = await call("HGETALL", `fonts:${name}`);
      const out: AppFont[] = [];
      for (let i = 1; i < flat.length; i += 2) out.push(JSON.parse(flat[i]) as AppFont);
      return out.sort((a, b) => a.file.localeCompare(b.file));
    },
    async fontData(name, file) {
      const b64: string | null = await call("GET", `font:${name}:${file}`);
      return b64 ? Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)) : null;
    },
    async putFont(name, font, data) {
      let bin = "";
      for (let i = 0; i < data.length; i += 0x8000) bin += String.fromCharCode(...data.subarray(i, i + 0x8000));
      await call("SET", `font:${name}:${font.file}`, btoa(bin));
      await call("HSET", `fonts:${name}`, font.file, JSON.stringify(font));
    },
    async removeFont(name, file) {
      await call("HDEL", `fonts:${name}`, file);
      await call("DEL", `font:${name}:${file}`);
    },
  };
}

/** The store from Vercel's Upstash variables, or null when none is connected. */
export function upstashFromEnv(env: Record<string, string | undefined>): Store | null {
  const url = env.KV_REST_API_URL ?? env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN ?? env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? upstashStore(url, token) : null;
}
