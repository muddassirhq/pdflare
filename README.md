<div align="center">

# PDFlare

**Serverless PDF rendering for any app.**
Send a template and data over HTTP, get a pixel-perfect PDF back. No servers to run.

[![CI](https://github.com/muddassirhq/pdflare/actions/workflows/ci.yml/badge.svg)](https://github.com/muddassirhq/pdflare/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](LICENSE)
[![GitHub stars](https://img.shields.io/github/stars/muddassirhq/pdflare?style=social)](https://github.com/muddassirhq/pdflare/stargazers)
[![Sponsor](https://img.shields.io/badge/sponsor-%E2%9D%A4-ea4aaa)](https://github.com/sponsors/muddassirhq)

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/muddassirhq/pdflare)
[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fmuddassirhq%2Fpdflare&env=RENDER_KEYS&envDescription=JSON%20map%20of%20app%20name%20to%20the%20SHA-256%20of%20its%20API%20key&envLink=https%3A%2F%2Fgithub.com%2Fmuddassirhq%2Fpdflare%23api-keys)

</div>

---

## Screenshots

<p align="center">
  <img src="docs/screenshots/home.png" alt="PDFlare home page on a desktop screen" width="70%" />
  <img src="docs/screenshots/home-mobile.png" alt="PDFlare home page on a phone" width="24%" />
</p>

<p align="center">
  <img src="docs/screenshots/admin.png" alt="Admin dashboard with app totals and the form to create an app" width="49%" />
  <img src="docs/screenshots/admin-apps.png" alt="Admin app list with monthly usage, caps and key actions" width="49%" />
</p>

The admin screenshots show sample apps.

## Why PDFlare

Most PDF services run a headless browser on a server you have to size, patch and pay for around the clock. PDFlare compiles documents with [Typst](https://typst.app), a modern typesetting system, and runs on serverless platforms that scale to zero.

- **Serverless.** Deploys to Cloudflare Workers (with Containers) or Vercel Functions. It sleeps when idle and wakes on the next request.
- **Fast.** A one-page document compiles in about 20 ms once warm.
- **Any app, one service.** Each app gets its own API key. Only key hashes are stored.
- **Reproducible.** The same request and timestamp always give the same bytes.
- **E-invoicing ready.** PDF/A-2b, A-3b, A-3u and A-4 output. PDF/A-3 can embed an XML invoice inside the PDF.
- **Sandboxed.** No network at compile time, no package downloads, a 20 s limit per compile and an empty workspace per job.
- **Fonts built in, and your own.** Fonts listed in `fonts.json` are fetched at build time and checked by SHA-256. Apps can link more fonts or upload their own.

## Quick start

1. Deploy with one of the buttons above.
2. Create an API key and its hash:

   ```sh
   KEY=$(openssl rand -hex 32)
   printf '%s' "$KEY" | sha256sum
   ```

3. Set `RENDER_KEYS` to `{"my-app": "<hash>"}` (see [API keys](#api-keys)).
4. Render your first PDF:

   ```sh
   curl -X POST https://<your-deployment>/v1/render \
     -H "Authorization: Bearer $KEY" \
     -H "Content-Type: application/json" \
     -d '{"main": "= Hello\nYour first PDF."}' \
     -o hello.pdf
   ```

## Examples

Data and images travel with the request. Templates read them as files:

```json
{
  "main": "#let d = json(\"data.json\")\n= Invoice #d.number\nTotal: #d.total",
  "files": { "data.json": "{\"number\": \"INV-001\", \"total\": \"1,250.00\"}" },
  "pdf": { "standard": "a-3b" }
}
```

Values in `inputs` are read in Typst as `sys.inputs`. Binary files are sent as `{ "base64": "..." }`.

## JavaScript client

[`@muddassirhq/pdflare`](clients/js) is a typed client with no dependencies, for Node, Bun, Deno, Workers and Vercel Functions:

```ts
import { PDFlare } from "@muddassirhq/pdflare";

const pdflare = new PDFlare({ baseUrl: "https://pdflare.example.com", apiKey: process.env.PDFLARE_KEY! });
const pdf = await pdflare.render({ main: "= Hello", pdf: { standard: "a-3b" } });
```

It also covers fonts, typed errors and the admin API. See its [README](clients/js#readme).

## API reference

Every call except `/health` sends `Authorization: Bearer <key>`.

Interactive API documentation is available at `/docs`, powered by Scalar. The machine-readable OpenAPI document is
available at `/openapi.json`.

`POST /v1/render`, body JSON:

| Field | Type | Meaning |
|---|---|---|
| `main` | string | Typst source of the main file (required) |
| `files` | object | Files the main file reads, by project path: a string for text, `{ "base64": "..." }` for bytes |
| `inputs` | object of strings | Read in Typst as `sys.inputs` |
| `format` | `pdf` or `svg` | Default `pdf` |
| `pdf.standard` | string | `1.7`, `2.0`, `a-2b`, `a-3b`, `a-3u`, `a-4`. `a-3b` lets a template attach an XML invoice inside the PDF |
| `pdf.timestamp` | integer | Creation time in seconds since 1970. The same request and timestamp give the same bytes |
| `fonts` | array | More fonts for this render: `{ "url", "sha256"? }` or `{ "base64" }`. See [Custom fonts](#custom-fonts) |

Answers:

| Status | Body |
|---|---|
| 200 | The PDF or SVG. `x-render-pages` and `x-render-ms` headers |
| 400 | `{ "error": "bad_request", "message" }` |
| 401 | Missing or wrong key |
| 413 | Body over 10 MB, or fonts over their limits |
| 422 | `{ "error": "compile_failed", "diagnostics": [{ "message", "path", "range", "severity" }] }` |
| 502 | `{ "error": "font_fetch_failed", "message" }`: a font link did not answer with the file |
| 504 | The compile ran over 20 s and was stopped |

`GET /v1/fonts` lists the font families, weights and styles the service holds (from `fonts.json`). Templates cannot import Typst packages: send their files in `files`.

### Custom fonts

Any font in TTF, OTF, TTC, WOFF or WOFF2 can be used, three ways. WOFF and WOFF2 are unpacked before the compile.

- **Link it.** `"fonts": [{ "url": "https://fonts.googleapis.com/css2?family=Lora:ital,wght@0,400;0,700;1,400" }]`. A stylesheet link brings every font it names; a link to one font file can add `"sha256"` to pin its exact bytes. Links must be https on an allowed host: `fonts.googleapis.com`, `fonts.gstatic.com`, `fonts.bunny.net` and `cdn.jsdelivr.net` by default, or the comma-separated list in `FONT_HOSTS` (`off` turns links off). No redirects are followed. Each running instance fetches a link once and keeps it for a day.
- **Send it.** `"fonts": [{ "base64": "<the font file>" }]`, within the 10 MB body.
- **Upload it for an app.** Through the [admin API](#admin-api) or the Fonts button on `/admin`. Every render from that app can use it.

Then name the family in the template: `#set text(font: "Lora")`. Up to 20 custom fonts per render, 8 MB per file and 24 MB together.

The compiler still has no network: the front door (Worker or function) fetches the fonts and hands their bytes to the compiler.

## API keys

`RENDER_KEYS` holds a JSON object of app name to the SHA-256 (hex) of that app's key. Give each app its own key, so one can be rotated without touching the others:

```json
{"billing": "<sha256 of key one>", "crm": "<sha256 of key two>"}
```

- **Cloudflare:** `npx wrangler secret put RENDER_KEYS`, or the Worker's Settings, Variables and Secrets.
- **Vercel:** Project Settings, Environment Variables.

`RENDER_KEYS` is optional once the admin API is on: apps added there get their own keys.

## Admin API

Optional. Manage apps without editing `RENDER_KEYS`: add an app and get its key once, pause it, set a monthly cap, replace its key, see renders per day. Turned on by an admin password and a database.

| Setting | Cloudflare | Vercel |
|---|---|---|
| Admin password | `npx wrangler secret put ADMIN_PASSWORD` | Environment variable `ADMIN_PASSWORD` |
| Database | D1 bound as `DB`, tables from `migrations/` | Storage, Upstash Redis, connected to the project |
| Hide the page, keep the API | `ADMIN_UI=off` | `ADMIN_UI=off` |

Cloudflare D1 setup:

```sh
npx wrangler d1 create pdflare
# add the printed binding to wrangler.jsonc as "DB"
npx wrangler d1 migrations apply pdflare --remote
```

The page at `/admin` uses the same API any other UI can call, with `Authorization: Bearer <ADMIN_PASSWORD>`:

| Request | Does |
|---|---|
| `GET /admin/api/apps` | Lists apps with this month's renders |
| `POST /admin/api/apps` `{"name","monthlyLimit"}` | Adds an app, returns its key once |
| `PATCH /admin/api/apps/{name}` `{"active","monthlyLimit"}` | Pauses, resumes or changes the cap (0 = no cap) |
| `POST /admin/api/apps/{name}/key` | Replaces the key, returns the new one once |
| `GET /admin/api/apps/{name}/usage?month=YYYY-MM` | Renders per day |
| `DELETE /admin/api/apps/{name}` | Removes the app, its usage and its fonts |
| `GET /admin/api/apps/{name}/fonts` | Lists the app's uploaded fonts |
| `PUT /admin/api/apps/{name}/fonts/{file}` | Uploads a font; the body is the file itself (TTF, OTF, TTC, WOFF or WOFF2, up to 1.9 MB) |
| `DELETE /admin/api/apps/{name}/fonts/{file}` | Removes an uploaded font |

Only successful renders are counted. An app at its cap gets `429 limit_reached` until the next month (UTC).

## Deployment

### Cloudflare Workers

Needs the Workers Paid plan, because Containers are part of it. The included usage covers a small instance that sleeps after 5 minutes idle.

```sh
pnpm install
npx wrangler login
pnpm run deploy            # builds the container image with Docker, then deploys
npx wrangler secret put RENDER_KEYS
```

Or import the repository in the Cloudflare dashboard (Workers & Pages, Create, Import a repository) to deploy on every push.

### Vercel

Click **Deploy with Vercel** above, or import the repository in the Vercel dashboard. The build fetches the fonts and the compiler runs inside the function.

| Limit on Vercel | Value |
|---|---|
| Request body | 4.5 MB (Vercel Functions limit) |
| Time per request | 30 s (`maxDuration` in `vercel.json`) |
| Memory | 1024 MB |

### How it works

| Platform | Front door | Compiler |
|---|---|---|
| Cloudflare | Worker (`src/worker.ts`) checks the key and the request | Cloudflare Container (`container/`, `Dockerfile`) |
| Vercel | Function (`api/index.ts`) with the same checks | In the same function |

Both use the same key check (`src/gate.ts`, `src/apps.ts`), admin API (`src/admin.ts`), font links and uploads (`src/fonts.ts`), product page (`src/site.ts`), request rules (`container/protocol.ts`), font unpacking (`container/fonts.ts`) and compiler (`container/compile.ts`).

## Development

```sh
pnpm install
pnpm test           # fetches the fonts once, then runs the tests with the real compiler
pnpm typecheck
pnpm run serve      # the compiler on http://localhost:8080 (POST /render, no key check)
```

Requires Node.js 22.18 or newer.

## Roadmap

- Typed client SDK for Python.
- Image output (PNG).

Ideas and votes are welcome in [Discussions](https://github.com/muddassirhq/pdflare/discussions).

## Contributing

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) to get started, and follow the [Code of Conduct](CODE_OF_CONDUCT.md).

## Security

Please report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md).

## Sponsors

PDFlare is free and open source. If it saves you time or money, consider [sponsoring its development](https://github.com/sponsors/muddassirhq).

## Author

PDFlare is created and maintained by [@muddassirhq](https://github.com/muddassirhq).

## License

[Apache-2.0](LICENSE). Copyright 2026 [@muddassirhq](https://github.com/muddassirhq). Typst is a trademark of Typst GmbH. PDFlare is an independent project and is not affiliated with Typst GmbH or Cloudflare, Inc.

### Attribution

You can use, change and sell PDFlare, including inside commercial products. Every copy you share, whether as source, a fork, a Docker image or bundled into your own product, must:

- **Always include the [LICENSE](LICENSE) file**, unchanged.
- Keep the [NOTICE](NOTICE) file and every copyright, patent, trademark and attribution notice already in the code.
- Mark the files you changed.

Please also credit the project where people will see it, such as your README, docs or about page:

```text
Powered by PDFlare (https://github.com/muddassirhq/pdflare), licensed under Apache-2.0.
```

The license gives no rights to the PDFlare name or logo, so don't present a fork or product as PDFlare itself or as endorsed by it. Running PDFlare as a hosted service without handing out its code carries no attribution duty, though a credit is appreciated. PDFs and SVGs you render with PDFlare are yours and need no attribution.
