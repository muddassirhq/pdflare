# Contributing to PDFlare

Thanks for helping. Bug reports, fixes, docs and ideas are all welcome.

## Ground rules

- Open an issue before a large change, so the approach can be agreed first.
- One change per pull request, with a test that covers it.
- Keep the request format backward compatible. A breaking change needs a new API version.
- Keep the sandbox closed: no network at compile time, no package downloads.

## Setup

```sh
pnpm install
pnpm test        # fetches the fonts once, then runs the tests with the real compiler
pnpm typecheck
```

Requires Node.js 22.18 or newer.

## Project layout

| Path | What it holds |
|---|---|
| `src/` | Cloudflare Worker front door and the shared key check (`gate.ts`) |
| `api/` | Vercel Function front door |
| `container/` | Request rules (`protocol.ts`), compiler thread (`compile.ts`) and HTTP server |
| `scripts/` | Font download with SHA-256 checks |
| `fonts.json` | The fonts the service ships with |
| `tests/` | Tests, run against the real compiler |

## Adding a font

Add an entry to `fonts.json` with its file name, download URL and SHA-256. Only fonts under the SIL Open Font License or a similar licence that allows redistribution are accepted.

## Pull requests

1. Fork the repository and create a branch.
2. Make the change with its test.
3. Run `pnpm typecheck` and `pnpm test`.
4. Open a pull request and fill in the template.

By contributing, you agree that your contribution is licensed under the [Apache License 2.0](LICENSE).
