// The product page at /, and the brand shared with the admin page.

import { metaTags, PREVIEW_ALT, type PageMeta } from "./meta.ts";

export const MARK = `<svg viewBox="0 0 32 32" width="22" height="22" aria-hidden="true"><path d="M16 2c1.6 5.2 7.5 8.6 7.5 16a7.5 7.5 0 0 1-15 0c0-3.3 1.6-5.6 3.4-7.4.2 2.4 1.2 4 2.8 4.8C13.6 10.8 14.2 6.4 16 2z" fill="var(--ember)"/><rect x="11" y="21" width="10" height="1.6" rx=".8" fill="var(--paper)"/><rect x="11" y="24.4" width="7" height="1.6" rx=".8" fill="var(--paper)"/></svg>`;

const FAVICON = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M16 2c1.6 5.2 7.5 8.6 7.5 16a7.5 7.5 0 0 1-15 0c0-3.3 1.6-5.6 3.4-7.4.2 2.4 1.2 4 2.8 4.8C13.6 10.8 14.2 6.4 16 2z" fill="#d9480f"/></svg>`)}`;

export const BRAND_CSS = `
  :root {
    color-scheme: light dark;
    --paper: #faf8f4; --sheet: #ffffff; --ink: #1b1a18; --soft: #5e5a53; --faint: #8f8a80;
    --line: #e6e1d8; --ember: #d9480f; --ember-soft: #fbe9df; --code: #f3f0ea;
    --serif: "Ibarra Real Nova", "Iowan Old Style", "Palatino Linotype", Palatino, "Book Antiqua", Georgia, ui-serif, serif;
    --sans: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    --mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  }
  @media (prefers-color-scheme: dark) {
    :root { --paper: #12110f; --sheet: #1a1916; --ink: #f1ede6; --soft: #b3ada3; --faint: #7d786f; --line: #2c2a26; --ember: #f0703a; --ember-soft: #2a1a12; --code: #1f1d1a; }
  }
  * { box-sizing: border-box; }
  html { -webkit-text-size-adjust: 100%; }
  body { margin: 0; background: var(--paper); color: var(--ink); font: 16px/1.6 var(--sans); -webkit-font-smoothing: antialiased; }
  a { color: inherit; }
  .wrap { max-width: 1040px; margin: 0 auto; padding: 0 24px; }
  .bar { display: flex; align-items: center; justify-content: space-between; height: 68px; }
  .brand { display: inline-flex; align-items: center; gap: 9px; font: 600 17px/1 var(--sans); letter-spacing: -.01em; text-decoration: none; }
  .nav { display: flex; gap: 22px; font-size: 14px; color: var(--soft); }
  .nav a { text-decoration: none; }
  .nav a:hover { color: var(--ink); }
  .btn { display: inline-flex; align-items: center; gap: 8px; height: 44px; padding: 0 20px; border-radius: 999px; font: 500 15px/1 var(--sans); text-decoration: none; border: 1px solid var(--line); background: transparent; color: var(--ink); cursor: pointer; }
  .btn.primary { background: var(--ink); color: var(--paper); border-color: var(--ink); }
  .btn:hover { border-color: var(--soft); }
  code, pre { font-family: var(--mono); }
`;

export function page(title: string, description: string, body: string, extraCss = "", meta: PageMeta = {}): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
${metaTags(title, description, meta)}
<meta name="theme-color" content="#faf8f4" />
<link rel="icon" href="${FAVICON}" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Ibarra+Real+Nova:ital,wght@0,400;0,500;0,600;1,400&display=swap" />
<style>${BRAND_CSS}${extraCss}</style>
</head>
<body>
${body}
</body>
</html>`;
}

const REPO = "https://github.com/muddassirhq/pdflare";

/** The public deployment, for a home page built without a request. */
const SITE = "https://pdflare.vercel.app";

const LANDING_CSS = `
  .hero { padding-top: 72px; padding-bottom: 56px; display: grid; grid-template-columns: 1.05fr .95fr; gap: 56px; align-items: center; }
  .eyebrow { display: inline-block; font: 500 12px/1 var(--sans); letter-spacing: .14em; text-transform: uppercase; color: var(--ember); margin-bottom: 22px; }
  h1 { font: 400 clamp(40px, 6vw, 58px)/1.04 var(--serif); letter-spacing: -.02em; margin: 0 0 22px; }
  h1 em { font-style: italic; color: var(--ember); }
  .lede { font-size: 18px; color: var(--soft); max-width: 30em; margin: 0 0 32px; }
  .ctas { display: flex; gap: 12px; flex-wrap: wrap; }
  .install { margin-top: 28px; font: 14px var(--mono); color: var(--faint); }
  .install b { color: var(--ink); font-weight: 500; }

  .doc { position: relative; width: min(100%, 380px); aspect-ratio: 1 / 1.414; margin: 0 auto; }
  .page { position: absolute; inset: 0; background: var(--sheet); border: 1px solid var(--line); border-radius: 2px; box-shadow: 0 1px 2px rgba(40, 30, 20, .06), 0 22px 44px -22px rgba(40, 30, 20, .3); }
  .page.b2 { transform: translate(-22px, 12px) rotate(-7deg); }
  .page.b1 { transform: translate(-10px, 5px) rotate(-3.5deg); }
  .page.front { display: flex; flex-direction: column; padding: 11% 9% 7%; transform: rotate(1deg); }
  .page .tab { position: absolute; top: 0; right: 9%; transform: translateY(-100%); background: var(--ember); color: #fff; font: 600 10px/1 var(--mono); letter-spacing: .1em; padding: 5px 8px 4px; border-radius: 3px 3px 0 0; }
  .page .head { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 1px solid var(--line); padding-bottom: 14px; margin-bottom: 16px; }
  .page .title { font: 400 26px/1 var(--serif); }
  .page .meta { font-size: 11px; color: var(--faint); text-align: right; line-height: 1.5; }
  .page .to { font-size: 12px; color: var(--faint); line-height: 1.5; margin: 0 0 18px; }
  .page .to b { display: block; color: var(--ink); font-weight: 500; }
  .page table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  .page th { text-align: left; font: 500 10px/1 var(--sans); letter-spacing: .08em; text-transform: uppercase; color: var(--faint); padding: 0 0 8px; border-bottom: 1px solid var(--line); }
  .page th:last-child, .page td:last-child { text-align: right; }
  .page td { padding: 7px 0; border-bottom: 1px dashed var(--line); color: var(--soft); }
  .page td:last-child { color: var(--ink); font-variant-numeric: tabular-nums; }
  .page .total td { border: 0; padding-top: 14px; font-weight: 600; color: var(--ink); font-size: 14px; }
  .page .note { margin: auto 0 14px; font-size: 11px; color: var(--faint); line-height: 1.6; }
  .page .foot { display: flex; justify-content: space-between; align-items: center; border-top: 1px solid var(--line); padding-top: 12px; font: 10.5px/1 var(--mono); color: var(--faint); }
  .page .stamp { border: 1.5px solid var(--ember); color: var(--ember); font: 600 10px/1 var(--mono); letter-spacing: .08em; padding: 5px 7px; border-radius: 3px; transform: rotate(-4deg); }

  section { padding: 56px 0; border-top: 1px solid var(--line); }
  h2 { font: 400 32px/1.15 var(--serif); letter-spacing: -.01em; margin: 0 0 12px; }
  .sub { color: var(--soft); margin: 0 0 36px; max-width: 36em; }
  .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 1px; background: var(--line); border: 1px solid var(--line); border-radius: 10px; overflow: hidden; }
  .cell { background: var(--paper); padding: 26px 24px; }
  .cell h3 { font: 600 15px/1.3 var(--sans); margin: 0 0 8px; }
  .cell p { margin: 0; color: var(--soft); font-size: 14.5px; }
  .cell .n { font: 400 13px/1 var(--mono); color: var(--ember); display: block; margin-bottom: 14px; }

  .code { background: var(--code); border: 1px solid var(--line); border-radius: 10px; overflow: hidden; }
  .code .tabs { display: flex; gap: 2px; padding: 10px 12px 0; border-bottom: 1px solid var(--line); }
  .code .tabs span { font: 500 12px/1 var(--sans); color: var(--faint); padding: 8px 10px 10px; }
  .code .tabs span.on { color: var(--ink); box-shadow: inset 0 -2px 0 var(--ember); }
  .code pre { margin: 0; padding: 22px 24px; font-size: 13px; line-height: 1.7; overflow-x: auto; color: var(--soft); }
  .code .k { color: var(--ember); }
  .code .s { color: var(--ink); }

  .steps { display: grid; grid-template-columns: repeat(3, 1fr); gap: 28px; counter-reset: s; }
  .steps div { padding-top: 18px; border-top: 2px solid var(--ink); }
  .steps h3 { font: 600 15px var(--sans); margin: 0 0 6px; }
  .steps p { margin: 0; color: var(--soft); font-size: 14.5px; }
  .license { margin: 36px 0 0; max-width: 44em; font-size: 14px; color: var(--soft); }
  .license a { color: var(--ink); }

  .close { text-align: center; padding-top: 80px; padding-bottom: 80px; }
  .close h2 { font-size: 40px; margin-bottom: 14px; }
  .close .ctas { justify-content: center; }
  footer { border-top: 1px solid var(--line); padding: 28px 0 40px; font-size: 13px; color: var(--faint); }
  footer .wrap { display: flex; justify-content: space-between; gap: 16px; flex-wrap: wrap; }
  footer a { text-decoration: none; }
  footer a:hover { color: var(--ink); }

  @media (max-width: 860px) {
    .hero { grid-template-columns: 1fr; padding-top: 40px; gap: 48px; }
    .doc { width: min(80%, 340px); }
    .grid, .steps { grid-template-columns: 1fr; }
    .nav .hide { display: none; }
  }
  @media (max-width: 480px) { h1 br { display: none; } }
`;

const landingHtml = (origin: string) => page(
  "PDFlare: PDFs from one API call",
  "Open-source PDF rendering on Cloudflare Workers or Vercel. Send a Typst template and data, get a pixel-perfect PDF back.",
  `<header class="wrap bar">
  <a class="brand" href="/">${MARK}PDFlare</a>
  <nav class="nav"><a href="/docs">API</a><a class="hide" href="${REPO}#deployment">Deploy</a><a href="${REPO}">GitHub</a></nav>
</header>

<main>
  <div class="wrap hero">
    <div>
      <span class="eyebrow">Open-source PDF rendering</span>
      <h1>Documents, <em>beautifully</em> set.<br /> From one API call.</h1>
      <p class="lede">Send a Typst template and its data over HTTP and get a pixel-perfect PDF back. PDFlare runs on Cloudflare Workers or Vercel, sleeps when idle and has no servers to look after.</p>
      <div class="ctas">
        <a class="btn primary" href="/docs">Read the API</a>
        <a class="btn" href="${REPO}">View on GitHub</a>
      </div>
      <p class="install"><b>POST</b> /v1/render &nbsp;·&nbsp; PDF or SVG &nbsp;·&nbsp; PDF/A-3 ready</p>
    </div>
    <div class="doc" aria-hidden="true">
      <div class="page b2"></div>
      <div class="page b1"></div>
      <div class="page front">
        <span class="tab">PDF</span>
        <div class="head"><span class="title">Invoice</span><span class="meta">INV-0042<br />16 Dec 2026</span></div>
        <p class="to">Billed to<b>Northwind Trading LLC</b></p>
        <table>
          <tr><th>Description</th><th>Amount</th></tr>
          <tr><td>Design system audit</td><td>AED 2,400.00</td></tr>
          <tr><td>Component library, 24 parts</td><td>AED 6,000.00</td></tr>
          <tr><td>Documentation site</td><td>AED 1,850.00</td></tr>
          <tr class="total"><td>Total</td><td>AED 10,250.00</td></tr>
        </table>
        <p class="note">Due 30 Dec 2026, by bank transfer.<br />Thank you for your business.</p>
        <div class="foot"><span class="stamp">PDF/A-3B</span><span>Page 1 of 1</span></div>
      </div>
    </div>
  </div>

  <section>
    <div class="wrap">
      <h2>Built for documents that matter.</h2>
      <p class="sub">Invoices, receipts, statements and certificates. Typeset by Typst, a modern typesetting system, not a headless browser.</p>
      <div class="grid">
        <div class="cell"><span class="n">01</span><h3>Fast</h3><p>A one-page document compiles in about 20 ms once warm.</p></div>
        <div class="cell"><span class="n">02</span><h3>Serverless</h3><p>One repo for Cloudflare Workers with Containers, or Vercel Functions. It scales to zero.</p></div>
        <div class="cell"><span class="n">03</span><h3>E-invoicing ready</h3><p>PDF/A-2b, A-3b, A-3u and A-4. PDF/A-3 can carry the XML invoice inside the PDF.</p></div>
        <div class="cell"><span class="n">04</span><h3>One service, many apps</h3><p>Each app gets its own key, a monthly cap and daily usage, managed from an admin API.</p></div>
        <div class="cell"><span class="n">05</span><h3>Reproducible</h3><p>The same request and timestamp give the same bytes, every time.</p></div>
        <div class="cell"><span class="n">06</span><h3>Sandboxed</h3><p>No network at compile time, a time limit per job and an empty workspace for each.</p></div>
      </div>
    </div>
  </section>

  <section>
    <div class="wrap">
      <h2>Your first PDF in one request.</h2>
      <p class="sub">Data and images travel with the request. Templates read them as files. Fonts like Ibarra Real Nova, Geist and Noto Sans Arabic are built in, and any other can be linked or uploaded.</p>
      <div class="code">
        <div class="tabs"><span class="on">curl</span></div>
<pre><span class="k">curl</span> -X POST https://your-deployment/v1/render \\
  -H <span class="s">"Authorization: Bearer $KEY"</span> \\
  -H <span class="s">"Content-Type: application/json"</span> \\
  -d <span class="s">'{"main": "= Hello\\nYour first PDF."}'</span> \\
  -o hello.pdf</pre>
      </div>
    </div>
  </section>

  <section>
    <div class="wrap">
      <h2>Yours to run.</h2>
      <p class="sub">Apache-2.0 licensed. Deploy it to your own account in a few minutes.</p>
      <div class="steps">
        <div><h3>Deploy</h3><p>One click to Cloudflare or Vercel, or import the repository.</p></div>
        <div><h3>Add an app</h3><p>Create a key from the admin API. Only its hash is stored.</p></div>
        <div><h3>Render</h3><p>POST a template and data. Get a PDF or SVG back.</p></div>
      </div>
      <p class="license">Free for personal and commercial use. Every copy you share must always include the LICENSE file, keep the NOTICE file and existing notices, and mark the files you change. A "Powered by PDFlare" credit is appreciated, and the documents you render are yours. <a href="${REPO}#attribution">Attribution guide</a></p>
    </div>
  </section>

  <div class="wrap close">
    <h2>Set your documents free.</h2>
    <div class="ctas"><a class="btn primary" href="${REPO}#deployment">Deploy PDFlare</a><a class="btn" href="/docs">API reference</a></div>
  </div>
</main>

<footer>
  <div class="wrap">
    <span>PDFlare · Apache-2.0</span>
    <span><a href="/docs">API</a> &nbsp;·&nbsp; <a href="${REPO}">GitHub</a> &nbsp;·&nbsp; <a href="/health">Status</a></span>
  </div>
</footer>`,
  LANDING_CSS,
  { url: `${origin}/`, image: `${origin}/og.png`, imageAlt: PREVIEW_ALT },
);

export function homePage(request?: Request): Response {
  const origin = request ? new URL(request.url).origin : SITE;
  return new Response(landingHtml(origin), { status: 200, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=300" } });
}
