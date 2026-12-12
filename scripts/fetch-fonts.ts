// Downloads the fonts listed in fonts.json into a folder and checks each file against its SHA-256.
// Used by the container image build, and locally before running the server by hand.
// Usage: node scripts/fetch-fonts.ts <folder> [fonts.json]

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [dir, manifest = new URL("../fonts.json", import.meta.url).pathname] = process.argv.slice(2);
if (!dir) throw new Error("usage: fetch-fonts.ts <folder> [fonts.json]");
const { fonts } = JSON.parse(readFileSync(manifest, "utf8")) as { fonts: { file: string; url: string; sha256: string }[] };
mkdirSync(dir, { recursive: true });

for (const f of fonts) {
  const path = join(dir, f.file);
  const have = existsSync(path) ? readFileSync(path) : null;
  const bytes = have && createHash("sha256").update(have).digest("hex") === f.sha256 ? have : Buffer.from(await (await fetch(f.url)).arrayBuffer());
  const sum = createHash("sha256").update(bytes).digest("hex");
  if (sum !== f.sha256) throw new Error(`${f.file}: expected ${f.sha256}, got ${sum}`);
  if (bytes !== have) writeFileSync(path, bytes);
}
console.log(`${fonts.length} fonts in ${dir}`);
