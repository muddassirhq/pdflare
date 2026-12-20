# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Vercel Functions deployment, with a Deploy with Vercel button.
- Deploy to Cloudflare button.
- Optional admin API and `/admin` page: apps, keys, monthly caps and usage, on D1 or Upstash Redis.
- Product page at `/`.
- Ibarra Real Nova in the built-in fonts, with its italic.
- Custom fonts in TTF, OTF, TTC, WOFF or WOFF2: font links (cached), fonts sent in the request, and fonts uploaded per app.
- `@muddassirhq/pdflare` JavaScript client in `clients/js`: render, fonts, typed errors and the admin API.

## [0.1.0]

### Added

- `POST /v1/render`: Typst to PDF or SVG, with data files, inputs and PDF/A output.
- `GET /v1/fonts` and `GET /health`.
- Per-app API keys stored as SHA-256 hashes.
- Cloudflare Worker front door with a Cloudflare Container compiler.
