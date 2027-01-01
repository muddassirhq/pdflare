// Search and link-preview tags for the pages PDFlare serves.

export interface PageMeta {
  /** Absolute address of the page, used as its canonical URL. */
  url?: string;
  /** Absolute address of a 1200×630 PNG preview. */
  image?: string;
  imageAlt?: string;
  /** For example "noindex, nofollow" on private pages. */
  robots?: string;
}

export const PREVIEW_ALT = "PDFlare: Documents, beautifully set. From one API call.";

const attr = (value: string) => value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export function metaTags(title: string, description: string, meta: PageMeta = {}): string {
  const tag = (kind: "name" | "property", key: string, value: string) => `<meta ${kind}="${key}" content="${attr(value)}" />`;
  const tags = [tag("name", "description", description)];
  if (meta.robots) tags.push(tag("name", "robots", meta.robots));
  if (meta.url) tags.push(`<link rel="canonical" href="${attr(meta.url)}" />`);
  tags.push(tag("property", "og:type", "website"), tag("property", "og:site_name", "PDFlare"), tag("property", "og:title", title), tag("property", "og:description", description));
  if (meta.url) tags.push(tag("property", "og:url", meta.url));
  if (meta.image) {
    tags.push(
      tag("property", "og:image", meta.image),
      tag("property", "og:image:type", "image/png"),
      tag("property", "og:image:width", "1200"),
      tag("property", "og:image:height", "630"),
      tag("property", "og:image:alt", meta.imageAlt ?? title),
    );
  }
  tags.push(tag("name", "twitter:card", meta.image ? "summary_large_image" : "summary"), tag("name", "twitter:title", title), tag("name", "twitter:description", description));
  if (meta.image) tags.push(tag("name", "twitter:image", meta.image), tag("name", "twitter:image:alt", meta.imageAlt ?? title));
  return tags.join("\n");
}
