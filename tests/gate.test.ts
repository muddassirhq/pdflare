import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { authenticate, fontFamilies, route } from "../src/gate.ts";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const keys = JSON.stringify({ billing: sha("key-one"), crm: sha("key-two") });

describe("render front door", () => {
  it("knows each client by its key", async () => {
    expect(await authenticate("Bearer key-one", keys)).toEqual({ client: "billing" });
    expect(await authenticate("Bearer key-two", keys)).toEqual({ client: "crm" });
  });

  it("refuses a wrong, missing or malformed key", async () => {
    expect(await authenticate("Bearer key-three", keys)).toBeNull();
    expect(await authenticate(null, keys)).toBeNull();
    expect(await authenticate("key-one", keys)).toBeNull();
    expect(await authenticate("Bearer key-one", undefined)).toBeNull();
    expect(await authenticate("Bearer key-one", "not json")).toBeNull();
  });

  it("routes render, fonts and health, and answers the rest itself", () => {
    const post = (headers: Record<string, string>) => new Request("https://render.test/v1/render", { method: "POST", headers });
    expect(route(post({ "content-type": "application/json" })).kind).toBe("render");
    expect(route(new Request("https://render.test/v1/fonts")).kind).toBe("fonts");
    expect(route(new Request("https://render.test/health")).kind).toBe("health");
    const status = (r: Request) => {
      const x = route(r);
      return x.kind === "error" ? x.response.status : 0;
    };
    expect(status(new Request("https://render.test/v1/render"))).toBe(405);
    expect(status(post({ "content-type": "text/plain" }))).toBe(415);
    expect(status(post({ "content-type": "application/json", "content-length": String(11 * 1024 * 1024) }))).toBe(413);
    expect(status(new Request("https://render.test/other"))).toBe(404);
  });

  it("routes public Scalar documentation and the OpenAPI document", () => {
    expect(route(new Request("https://render.test/docs")).kind).toBe("docs");
    expect(route(new Request("https://render.test/scalar")).kind).toBe("docs");
    expect(route(new Request("https://render.test/openapi.json")).kind).toBe("openapi");
  });

  it("lists each font family once with its weights", () => {
    const geist = fontFamilies().find((f) => f.family === "Geist");
    expect(geist?.weights).toEqual([400, 500, 600, 700]);
    expect(geist?.styles).toEqual(["normal"]);
    const ibarra = fontFamilies().find((f) => f.family === "Ibarra Real Nova");
    expect(ibarra).toEqual({ family: "Ibarra Real Nova", weights: [400, 500, 600, 700], styles: ["normal", "italic"] });
    expect(new Set(fontFamilies().map((f) => f.family)).size).toBe(fontFamilies().length);
  });
});
