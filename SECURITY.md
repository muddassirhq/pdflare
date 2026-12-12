# Security policy

## Supported versions

Security fixes go to the latest release on `main`.

## Reporting a vulnerability

Please do not open a public issue. Report it privately through [GitHub security advisories](https://github.com/muddassirhq/pdflare/security/advisories/new).

Include the steps to reproduce, the affected platform (Cloudflare or Vercel) and the impact you see. You will get an answer within 5 working days, and a fix or a plan within 30 days.

## Scope

In scope: the key check, request validation, the compile sandbox (file access, network, time limits) and anything that lets one app read another app's data.

Out of scope: denial of service through very large valid documents within the documented limits.
