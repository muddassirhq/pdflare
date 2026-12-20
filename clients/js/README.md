# @muddassirhq/pdflare

Typed client for [PDFlare](https://github.com/muddassirhq/pdflare), the open-source service that turns Typst templates into PDFs and SVGs. No dependencies. Runs on Node 20+, Bun, Deno, Cloudflare Workers and Vercel Functions.

```sh
npm install @muddassirhq/pdflare
```

You need a PDFlare deployment and an app key. Create the app in your deployment's `/admin` page, or with `PDFlareAdmin` below.

## Render a PDF

```ts
import { PDFlare } from "@muddassirhq/pdflare";
import { writeFile } from "node:fs/promises";

const pdflare = new PDFlare({
  baseUrl: "https://pdflare.example.com",
  apiKey: process.env.PDFLARE_KEY!,
});

const pdf = await pdflare.render({
  main: `#set page("a4")
= Invoice #sys.inputs.number
Total: #sys.inputs.total`,
  inputs: { number: "INV-0042", total: "AED 10,250.00" },
  pdf: { standard: "a-3b" },
});

await writeFile("invoice.pdf", pdf);
```

`render` returns the PDF as a `Uint8Array`. `renderSvg` takes the same options and returns the SVG markup.

### Options

| Option | What it does |
|---|---|
| `main` | Typst source of the main file. Required. |
| `files` | Files the template reads, by path: text as a string, images and other files as a `Uint8Array`, `ArrayBuffer` or `{ base64 }`. |
| `inputs` | Values read in Typst as `sys.inputs`. Numbers, booleans and objects are sent as strings (objects as JSON). |
| `pdf.standard` | `1.7`, `2.0`, `a-2b`, `a-3b`, `a-3u` or `a-4`. |
| `pdf.timestamp` | A `Date` or seconds since 1970. Same request and timestamp give the same bytes. |
| `fonts` | Extra fonts for this render: `{ url }` links on hosts the deployment allows (Google Fonts, Bunny Fonts, jsDelivr by default), or font files as bytes. TTF, OTF, TTC, WOFF and WOFF2. |
| `signal` | An `AbortSignal` to cancel the request. |

### Fonts

```ts
await pdflare.render({
  main: `#set text(font: "Geist")\nHello`,
  fonts: [{ url: "https://fonts.googleapis.com/css2?family=Geist:wght@400;600" }],
});

const families = await pdflare.fonts(); // built-in fonts and the app's uploads
```

## Errors

Every failure throws a `PDFlareError` with the HTTP `status`, the API's `code` and, when Typst could not compile the template, its `diagnostics`.

```ts
import { PDFlareError } from "@muddassirhq/pdflare";

try {
  await pdflare.render({ main: "#undefined-thing" });
} catch (e) {
  if (e instanceof PDFlareError && e.code === "compile_failed") console.error(e.diagnostics);
  else throw e;
}
```

| Status | Code | Meaning |
|---|---|---|
| 0 | `network`, `timeout`, `aborted` | No answer came back. |
| 400 | from the API | The request was not valid. |
| 401 | `unauthorized` | The key is missing, wrong or switched off. |
| 422 | `compile_failed` | Typst could not compile the template. See `diagnostics`. |
| 429 | `limit_reached` | The app reached its monthly cap. |
| 502 | `font_fetch_failed` | A font link could not be fetched. |
| 504 | `timeout` | Compilation took too long. |

## Manage apps and fonts

`PDFlareAdmin` uses the deployment's admin password. Keep it on your server, never in a browser.

```ts
import { PDFlareAdmin } from "@muddassirhq/pdflare";
import { readFile } from "node:fs/promises";

const admin = new PDFlareAdmin({ baseUrl: "https://pdflare.example.com", password: process.env.PDFLARE_ADMIN! });

const { key } = await admin.createApp("invoices", { monthlyLimit: 1000 }); // shown only once
await admin.uploadFont("invoices", "Brand-Regular.woff2", await readFile("Brand-Regular.woff2"));
const usage = await admin.usage("invoices"); // renders per day this month
```

Also: `apps()`, `app(name)`, `updateApp(name, { active, monthlyLimit })`, `rotateKey(name)`, `deleteApp(name)`, `appFonts(name)` and `deleteFont(name, file)`.

## Releasing (maintainers)

The `Publish client` workflow publishes this package to npm with trusted publishing, so no npm token is stored and every release carries provenance. To release, raise `version` in this folder's `package.json`, merge it, then push a matching tag:

```sh
git tag client-v0.1.1 && git push origin client-v0.1.1
```

## License

[Apache-2.0](LICENSE). Copyright 2026 [@muddassirhq](https://github.com/muddassirhq). If you redistribute this package or a modified copy, always include the LICENSE file, keep the NOTICE file and existing notices, and mark the files you changed. See the [attribution guide](https://github.com/muddassirhq/pdflare#attribution).
