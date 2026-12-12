# PDFlare

Serverless PDF rendering for any app. Runs on any Cloudflare Workers Paid plan: send a template and data, get a PDF back.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/muddassirhq/pdflare)

```sh
curl -X POST https://pdflare.<your-subdomain>.workers.dev/v1/render \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"main": "= Hello\nYour first PDF."}' -o hello.pdf
```

Templates are written in [Typst](https://typst.app), a modern typesetting language.

Compiles Typst to PDF or SVG over HTTP for any client product. A Worker checks the caller's key, and a Cloudflare Container runs the native Typst compiler (typst.ts 0.7.0, the same Typst the VirtualCFO browser app uses).

## API

Every call except `/health` sends `Authorization: Bearer <key>`.

`POST /v1/render`, body JSON:

| Field | Type | Meaning |
|---|---|---|
| `main` | string | Typst source of the main file (required) |
| `files` | object | Files the main file reads, by project path: a string for text, `{ "base64": "..." }` for bytes |
| `inputs` | object of strings | Read in Typst as `sys.inputs` |
| `format` | `pdf` or `svg` | Default `pdf` |
| `pdf.standard` | string | `1.7`, `2.0`, `a-2b`, `a-3b`, `a-3u`, `a-4`. `a-3b` lets a template attach an XML invoice inside the PDF |
| `pdf.timestamp` | integer | Creation time in seconds since 1970. The same request and timestamp give the same bytes |

Answers:

| Status | Body |
|---|---|
| 200 | The PDF or SVG. `x-render-pages` and `x-render-ms` headers |
| 400 | `{ "error": "bad_request", "message" }` |
| 401 | Missing or wrong key |
| 413 | Body over 10 MB |
| 422 | `{ "error": "compile_failed", "diagnostics": [{ "message", "path", "range", "severity" }] }` |
| 504 | The compile ran over 20 s and was stopped |

`GET /v1/fonts` lists the font families and weights the container holds (from `fonts.json`). Templates cannot import Typst packages: send their files in `files`.

## Keys

`RENDER_KEYS` is a secret holding a JSON object of client name to the SHA-256 (hex) of that client's key:

```sh
printf '%s' "$KEY" | sha256sum
wrangler secret put RENDER_KEYS   # {"virtualcfo": "<hash>", "other-product": "<hash>"}
```

## Run locally

```sh
pnpm install
pnpm fonts        # downloads fonts.json into .fonts and checks each hash
mkdir -p .project
pnpm serve        # container server on :8080, POST /render
pnpm test
pnpm typecheck
```

`wrangler dev` and `wrangler deploy` build the container image with Docker. Containers need the Workers Paid plan.

## Deploy

From a machine with Docker running, signed in to the Cloudflare account:

```sh
pnpm install
npx wrangler login
pnpm deploy                      # builds the image, pushes it and deploys the Worker
npx wrangler secret put RENDER_KEYS
curl https://pdflare.<your-subdomain>.workers.dev/health
```

Or connect this repository in the Cloudflare dashboard (Workers & Pages, Create, Import a repository). Builds then deploy on every push to `main`. Set `RENDER_KEYS` under the Worker's Settings, Variables and Secrets.

The first container start takes about 2 s. It sleeps after 5 minutes idle.
