import { describe, expect, it } from "vitest";
import { adminPage } from "../src/admin.ts";
import { memoryStore } from "../src/store-memory.ts";

describe("admin dashboard", () => {
  it("provides labeled controls, status and accessible confirmations without embedding credentials", async () => {
    const password = "synthetic-admin-password-do-not-embed";
    const response = await adminPage({ password, store: memoryStore() });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
    const html = await response.text();
    for (const label of ["pw", "newName", "newLimit"]) {
      expect(html).toContain('for="' + label + '"');
      expect(html).toContain('id="' + label + '"');
    }
    expect(html).toContain('role="status"');
    expect(html).toContain('<dialog id="confirmDialog"');
    expect(html).toContain('value="cancel" autofocus');
    expect(html).toContain('id="newKey"');
    expect(html).not.toContain(password);
    expect(html).toContain('cache: "no-store"');
    const script = html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
    expect(script).toBeTruthy();
    expect(() => new Function(script!)).not.toThrow();
    expect(script).not.toContain("innerHTML");
  });

  it("does not expose the UI when disabled or without an admin password", async () => {
    expect((await adminPage({ store: memoryStore() })).status).toBe(404);
    expect((await adminPage({ password: "synthetic", ui: "off", store: memoryStore() })).status).toBe(404);
  });
});
