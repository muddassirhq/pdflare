import { describe, expect, it } from "vitest";
import { checkRequest, LIMITS, safePath } from "../container/protocol.ts";

describe("render request", () => {
  it("fills the defaults", () => {
    const r = checkRequest({ main: "= Hello" });
    expect(r).toEqual({ ok: true, request: { main: "= Hello", files: {}, inputs: {}, format: "pdf", pdf: { standard: undefined, timestamp: undefined }, fonts: [] } });
  });

  it("takes text and base64 files, inputs, svg and a PDF standard", () => {
    const r = checkRequest({ main: "#x", files: { "data.json": "{}", "img/logo.png": { base64: "AA==" } }, inputs: { data: "{}" }, format: "svg", pdf: { standard: "a-3b", timestamp: 1798761600 } });
    expect(r.ok).toBe(true);
  });

  it.each([
    [null, "body must be a JSON object"],
    [{}, "main must be"],
    [{ main: "x", files: { "../etc/passwd": "x" } }, "file path not allowed"],
    [{ main: "x", files: { "a//b": "x" } }, "file path not allowed"],
    [{ main: "x", files: { a: 3 } }, "must be text or { base64 }"],
    [{ main: "x", inputs: { a: 1 } }, "inputs must be"],
    [{ main: "x", format: "docx" }, "format must be"],
    [{ main: "x", pdf: { standard: "a-1a" } }, "pdf.standard must be"],
    [{ main: "x", pdf: { timestamp: -1 } }, "pdf.timestamp"],
    [{ main: '#import "@preview/tablex:0.0.9": tablex' }, "imports a Typst package"],
    [{ main: "x", files: { "lib.typ": '#include "@local/x:1.0.0"' } }, "imports a Typst package"],
    [{ main: "x", fonts: {} }, "fonts must be a list"],
    [{ main: "x", fonts: [{ url: "https://fonts.gstatic.com/a.ttf" }] }, "must be { url } or { base64 }"],
    [{ main: "x", fonts: Array.from({ length: LIMITS.fonts + 1 }, () => ({ base64: "AA==" })) }, `at most ${LIMITS.fonts} fonts`],
  ])("refuses %j", (body, message) => {
    const r = checkRequest(body);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain(message);
  });

  it("caps the number of files", () => {
    const files = Object.fromEntries(Array.from({ length: LIMITS.files + 1 }, (_, i) => [`f${i}.txt`, "x"]));
    expect(checkRequest({ main: "x", files }).ok).toBe(false);
  });

  it("allows nested and rooted paths", () => {
    expect(safePath("/vcfo-images/1.png")).toBe(true);
    expect(safePath("a/b/c.typ")).toBe(true);
    expect(safePath("a/./b")).toBe(false);
    expect(safePath("a\\b")).toBe(false);
  });
});
