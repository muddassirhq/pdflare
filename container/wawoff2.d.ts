declare module "wawoff2/decompress.js" {
  /** WOFF2 bytes to TTF or OTF bytes. */
  export default function decompress(woff2: Uint8Array): Promise<Uint8Array>;
}
