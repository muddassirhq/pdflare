// Apps managed from the admin page: each has its own key (only its hash is stored), an on/off switch and a monthly cap.
// The same Store interface is backed by Upstash Redis on Vercel and by D1 on Cloudflare.

import { authenticate } from "./gate.ts";

export interface App {
  name: string;
  keyHash: string;
  active: boolean;
  /** Renders allowed per calendar month (UTC). 0 means no cap. */
  monthlyLimit: number;
  createdAt: string;
}

export interface Store {
  list(): Promise<App[]>;
  get(name: string): Promise<App | null>;
  byKeyHash(hash: string): Promise<App | null>;
  /** Saves the app; pass the hash it had before when its key changed. */
  put(app: App, previousKeyHash?: string): Promise<void>;
  remove(name: string): Promise<void>;
  bump(name: string, day: string): Promise<void>;
  /** Renders per day ("YYYY-MM-DD") in the month ("YYYY-MM"). */
  usage(name: string, month: string): Promise<Record<string, number>>;
}

export interface Caller {
  client: string;
  /** 0 means no cap. */
  limit: number;
}

export const sha256Hex = async (text: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");

export const bearer = (authorization: string | null) => authorization?.match(/^Bearer\s+(\S+)$/)?.[1] ?? null;

/** A new app key: "pf_" and 32 random bytes, base64url. */
export function newKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return "pf_" + btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export const today = (now = new Date()) => now.toISOString().slice(0, 10);
export const thisMonth = (now = new Date()) => now.toISOString().slice(0, 7);
export const total = (days: Record<string, number>) => Object.values(days).reduce((a, b) => a + b, 0);

/** Keys from RENDER_KEYS first, then apps from the admin page. A paused app is refused. */
export async function identify(authorization: string | null, keys: string | undefined, store: Store | null): Promise<Caller | null> {
  const fixed = await authenticate(authorization, keys);
  if (fixed) return { client: fixed.client, limit: 0 };
  const key = bearer(authorization);
  if (!key || !store) return null;
  const app = await store.byKeyHash(await sha256Hex(key));
  return app?.active ? { client: app.name, limit: app.monthlyLimit } : null;
}

/** The month's count when the caller has reached its cap, otherwise null. */
export async function capReached(store: Store | null, caller: Caller, now = new Date()): Promise<{ used: number; limit: number } | null> {
  if (!store || caller.limit <= 0) return null;
  const used = total(await store.usage(caller.client, thisMonth(now)));
  return used >= caller.limit ? { used, limit: caller.limit } : null;
}
