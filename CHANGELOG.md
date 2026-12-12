# Changelog

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- Vercel Functions deployment, with a Deploy with Vercel button.
- Deploy to Cloudflare button.

## [0.1.0]

### Added

- `POST /v1/render`: Typst to PDF or SVG, with data files, inputs and PDF/A output.
- `GET /v1/fonts` and `GET /health`.
- Per-app API keys stored as SHA-256 hashes.
- Cloudflare Worker front door with a Cloudflare Container compiler.
