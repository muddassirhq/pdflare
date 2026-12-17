// Runs the real native compiler through the container's HTTP server, with the repository's IBM Plex Sans.
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Renderer, renderServer } from "../container/server.ts";

const fonts = join(__dirname, "../.fonts");
let base = "";
let close = async () => {};

beforeAll(async () => {
  const renderer = new Renderer({ workspace: mkdtempSync(join(tmpdir(), "render-")), fontDirs: [fonts], timeoutMs: 3_000 });
  await renderer.start();
  const server = renderServer(renderer).listen(0);
  await new Promise((r) => server.once("listening", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = async () => {
    server.close();
    await renderer.close();
  };
}, 60_000);
afterAll(() => close());

const render = (body: unknown) => fetch(`${base}/render`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("render container", () => {
  it("compiles Typst with data files and inputs to a PDF", async () => {
    const res = await render({
      main: '#set text(font: "IBM Plex Sans")\n#let d = json("data/doc.json")\n= #d.title\n#sys.inputs.who',
      files: { "data/doc.json": JSON.stringify({ title: "Tax invoice" }) },
      inputs: { who: "Client" },
      pdf: { standard: "a-3b", timestamp: 1798761600 },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(res.headers.get("x-render-pages")).toBe("1");
    const pdf = new Uint8Array(await res.arrayBuffer());
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe("%PDF-");
  });

  it("embeds Ibarra Real Nova in its upright, bold and italic styles", async () => {
    const res = await render({ main: '#set text(font: "Ibarra Real Nova")\nInvoice *total* _due_', pdf: { timestamp: 1798761600 } });
    expect(res.status).toBe(200);
    const pdf = Buffer.from(await res.arrayBuffer()).toString("latin1");
    for (const face of ["IbarraRealNova-Regular", "IbarraRealNova-Bold", "IbarraRealNova-Italic"]) expect(pdf).toContain(face);
  });

  it("gives the same bytes for the same request and timestamp", async () => {
    const body = { main: "= Same", pdf: { timestamp: 1798761600 } };
    const a = new Uint8Array(await (await render(body)).arrayBuffer());
    const b = new Uint8Array(await (await render(body)).arrayBuffer());
    expect(Buffer.compare(a, b)).toBe(0);
  });

  it("draws SVG on request", async () => {
    const res = await render({ main: "= Picture", format: "svg" });
    expect(res.headers.get("content-type")).toBe("image/svg+xml");
    expect(await res.text()).toContain("<svg");
  });

  it("answers a Typst error with its diagnostics", async () => {
    const res = await render({ main: "#let x = \n#nosuchfunction()" });
    expect(res.status).toBe(422);
    const body = (await res.json()) as { diagnostics: { message: string; severity: string }[] };
    expect(body.diagnostics[0].severity).toBe("error");
  });

  it("does not let a template read the container's files", async () => {
    const res = await render({ main: '#read("/etc/passwd")' });
    expect(res.status).toBe(422);
  });

  it("forgets the files of the previous request", async () => {
    await render({ main: '#read("note.txt")', files: { "note.txt": "first" } });
    expect((await render({ main: '#read("note.txt")' })).status).toBe(422);
  });

  it("stops a compile that runs too long, and keeps serving", async () => {
    const res = await render({ main: "#for i in range(1000000) { for j in range(1000000) { } }" });
    expect(res.status).toBe(504);
    expect((await render({ main: "= After" })).status).toBe(200);
  }, 30_000);

  it("refuses a request that is not JSON or breaks the rules", async () => {
    expect((await fetch(`${base}/render`, { method: "POST", body: "nope" })).status).toBe(400);
    expect((await render({ main: "x", files: { "../x": "y" } })).status).toBe(400);
  });
});
