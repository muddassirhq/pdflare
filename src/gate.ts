// The front door's rules, kept apart from the container glue so they run in plain tests.

import { LIMITS } from "../container/protocol.ts";
import manifest from "../fonts.json" with { type: "json" };

export interface Caller {
  client: string;
}

const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

/**
 * `keys` is the RENDER_KEYS secret: a JSON object of client name to the SHA-256 (hex) of that client's key.
 * Only hashes are stored, so the secret never holds a usable key.
 */
export async function authenticate(authorization: string | null, keys: string | undefined): Promise<Caller | null> {
  const key = authorization?.match(/^Bearer\s+(\S+)$/)?.[1];
  if (!key || !keys) return null;
  let table: Record<string, string>;
  try {
    table = JSON.parse(keys);
  } catch {
    return null;
  }
  const digest = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
  let match: string | null = null;
  for (const [client, hash] of Object.entries(table)) {
    let diff = hash.length ^ digest.length;
    for (let i = 0; i < digest.length; i++) diff |= digest.charCodeAt(i) ^ (hash.charCodeAt(i) || 0);
    if (diff === 0) match = client;
  }
  return match ? { client: match } : null;
}

export const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

/** The families the container's fonts provide, for callers choosing a font. */
export function fontFamilies(): { family: string; weights: number[]; styles: string[] }[] {
  const by = new Map<string, { weights: Set<number>; styles: Set<string> }>();
  for (const f of manifest.fonts as { family: string; weight: number; style?: string }[]) {
    const e = by.get(f.family) ?? { weights: new Set(), styles: new Set() };
    e.weights.add(f.weight);
    e.styles.add(f.style ?? "normal");
    by.set(f.family, e);
  }
  return [...by].map(([family, e]) => ({ family, weights: [...e.weights], styles: [...e.styles] }));
}

export type Route =
  | { kind: "home" }
  | { kind: "og-image" }
  | { kind: "health" }
  | { kind: "fonts" }
  | { kind: "docs" }
  | { kind: "openapi" }
  | { kind: "render" }
  | { kind: "admin" }
  | { kind: "admin-api" }
  | { kind: "error"; response: Response };

/** Decides what a request is before any key check or container wake-up. */
export function route(request: Request): Route {
  const { pathname } = new URL(request.url);
  if (request.method === "GET" && pathname === "/") return { kind: "home" };
  if (request.method === "GET" && pathname === "/og.png") return { kind: "og-image" };
  if (request.method === "GET" && (pathname === "/docs" || pathname === "/scalar")) return { kind: "docs" };
  if (request.method === "GET" && pathname === "/openapi.json") return { kind: "openapi" };
  if (request.method === "GET" && pathname === "/health") return { kind: "health" };
  if (request.method === "GET" && pathname === "/admin") return { kind: "admin" };
  if (pathname.startsWith("/admin/api/") || pathname === "/admin/api") return { kind: "admin-api" };
  if (request.method === "GET" && pathname === "/v1/fonts") return { kind: "fonts" };
  if (pathname === "/v1/render") {
    if (request.method !== "POST") return { kind: "error", response: json(405, { error: "method_not_allowed" }, { allow: "POST" }) };
    const length = Number(request.headers.get("content-length") ?? "0");
    if (length > LIMITS.body) return { kind: "error", response: json(413, { error: "too_large", limit: LIMITS.body }) };
    if (!request.headers.get("content-type")?.startsWith("application/json")) return { kind: "error", response: json(415, { error: "unsupported_media_type", expected: "application/json" }) };
    return { kind: "render" };
  }
  return { kind: "error", response: json(404, { error: "not_found" }) };
}
