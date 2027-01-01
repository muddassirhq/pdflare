import { describe, expect, it } from "vitest";
import { route } from "../src/gate.ts";
import { ogImage } from "../src/og-image.ts";
import { scalarHtml } from "../src/openapi.ts";
import { homePage } from "../src/site.ts";

describe("search and link previews", () => {
  it("gives the home page a canonical URL and a large preview card", async () => {
    const html = await homePage(new Request("https://pdf.example.com/")).text();
    expect(html).toContain('<link rel="canonical" href="https://pdf.example.com/" />');
    expect(html).toContain('<meta property="og:url" content="https://pdf.example.com/" />');
    expect(html).toContain('<meta property="og:image" content="https://pdf.example.com/og.png" />');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(html).toContain('<meta name="twitter:image" content="https://pdf.example.com/og.png" />');
    expect(html).not.toContain("noindex");
  });

  it("keeps a space between the headline's two sentences when the line break is hidden", async () => {
    const html = await homePage().text();
    expect(html).toContain("set.<br /> From one API call.");
  });

  it("serves the preview image at /og.png as a 1200×630 PNG", async () => {
    expect(route(new Request("https://pdf.example.com/og.png")).kind).toBe("og-image");
    const res = ogImage();
    expect(res.headers.get("content-type")).toBe("image/png");
    const png = new DataView(await res.arrayBuffer());
    expect(png.getUint32(0)).toBe(0x89504e47);
    expect([png.getUint32(16), png.getUint32(20)]).toEqual([1200, 630]);
  });

  it("describes the API reference", () => {
    const html = scalarHtml("/openapi.json", "https://pdf.example.com");
    expect(html).toContain('<link rel="canonical" href="https://pdf.example.com/docs" />');
    expect(html).toContain('<meta name="description"');
    expect(html).toContain('<meta property="og:image" content="https://pdf.example.com/og.png" />');
  });
});
