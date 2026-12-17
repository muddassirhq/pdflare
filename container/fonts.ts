// Turns a custom font file into what the compiler reads: TTF, OTF and TTC pass through, WOFF and WOFF2 are unpacked.
// Runs before the compile thread starts, so a bad file is refused with a clear message instead of a compile error.

/// <reference path="./wawoff2.d.ts" />
import { inflateSync } from "node:zlib";
import decompressWoff2 from "wawoff2/decompress.js";
import { LIMITS } from "./protocol.ts";

const SFNT = new Set([0x00010000, 0x74727565 /* true */, 0x4f54544f /* OTTO */, 0x74746366 /* ttcf */]);
const WOFF = 0x774f4646;
const WOFF2 = 0x774f4632;

export class FontError extends Error {}

/** WOFF 1.0: each table is zlib-compressed on its own; rebuild the sfnt table directory around them. */
function unpackWoff(b: Buffer): Buffer {
  const flavor = b.readUInt32BE(4);
  const n = b.readUInt16BE(12);
  if (44 + n * 20 > b.length) throw new FontError("table directory is cut short");
  const tables: { tag: number; sum: number; data: Buffer }[] = [];
  let size = 12 + 16 * n;
  for (let i = 0; i < n; i++) {
    const o = 44 + i * 20;
    const [tag, offset, compLength, origLength, sum] = [0, 4, 8, 12, 16].map((d) => b.readUInt32BE(o + d));
    size += origLength + 3;
    if (offset + compLength > b.length || size > LIMITS.fontUnpacked) throw new FontError("a table is out of range");
    const raw = b.subarray(offset, offset + compLength);
    const data = compLength < origLength ? inflateSync(raw, { maxOutputLength: origLength }) : raw;
    if (data.length !== origLength) throw new FontError("a table did not unpack to its stated size");
    tables.push({ tag, sum, data });
  }
  let selector = 0;
  while (1 << (selector + 1) <= n) selector++;
  const range = (1 << selector) * 16;
  const head = Buffer.alloc(12 + 16 * n);
  head.writeUInt32BE(flavor, 0);
  head.writeUInt16BE(n, 4);
  head.writeUInt16BE(range, 6);
  head.writeUInt16BE(selector, 8);
  head.writeUInt16BE(n * 16 - range, 10);
  const parts: Buffer[] = [head];
  let at = head.length;
  tables.forEach((t, i) => {
    const d = 12 + i * 16;
    head.writeUInt32BE(t.tag, d);
    head.writeUInt32BE(t.sum, d + 4);
    head.writeUInt32BE(at, d + 8);
    head.writeUInt32BE(t.data.length, d + 12);
    const pad = (4 - (t.data.length % 4)) % 4;
    parts.push(t.data, Buffer.alloc(pad));
    at += t.data.length + pad;
  });
  return Buffer.concat(parts);
}

/** The font as TTF, OTF or TTC bytes. Throws FontError, naming the font, when it is none of the five formats. */
export async function toSfnt(name: string, bytes: Buffer): Promise<Buffer> {
  try {
    const magic = bytes.length >= 12 ? bytes.readUInt32BE(0) : 0;
    if (SFNT.has(magic)) return bytes;
    if (magic !== WOFF && magic !== WOFF2) throw new FontError("not a TTF, OTF, TTC, WOFF or WOFF2 file");
    if (bytes.length < 48) throw new FontError("file is cut short");
    if (bytes.readUInt32BE(16) > LIMITS.fontUnpacked) throw new FontError(`unpacks to more than ${LIMITS.fontUnpacked} bytes`);
    const out = magic === WOFF ? unpackWoff(bytes) : Buffer.from(await decompressWoff2(bytes));
    if (out.length > LIMITS.fontUnpacked || !SFNT.has(out.readUInt32BE(0))) throw new FontError("did not unpack to a font");
    return out;
  } catch (e) {
    throw new FontError(`font ${name}: ${e instanceof FontError ? e.message : "could not be read"}`);
  }
}
