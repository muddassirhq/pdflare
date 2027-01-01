import { metaTags, PREVIEW_ALT } from "./meta.ts";

export const openApiDocument = {
  openapi: "3.1.0",
  info: {
    title: "PDFlare API",
    version: "0.1.0",
    description: "Serverless PDF and SVG rendering from Typst templates.",
  },
  servers: [{ url: "/", description: "This deployment" }],
  tags: [{ name: "Rendering" }, { name: "Fonts" }, { name: "Health" }],
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer" },
    },
    schemas: {
      RenderRequest: {
        type: "object",
        required: ["main"],
        properties: {
          main: { type: "string", description: "Typst source of the main file." },
          files: {
            type: "object",
            additionalProperties: {
              oneOf: [
                { type: "string" },
                { type: "object", required: ["base64"], properties: { base64: { type: "string" } } },
              ],
            },
            description: "Files read by the main file, keyed by project path.",
          },
          inputs: { type: "object", additionalProperties: { type: "string" }, description: "Values available in Typst as sys.inputs." },
          format: { type: "string", enum: ["pdf", "svg"], default: "pdf" },
          pdf: {
            type: "object",
            properties: {
              standard: { type: "string", enum: ["1.7", "2.0", "a-2b", "a-3b", "a-3u", "a-4"] },
              timestamp: { type: "integer", minimum: 0, description: "Whole seconds since 1970-01-01 UTC." },
            },
          },
          fonts: {
            type: "array",
            maxItems: 20,
            description:
              "Fonts for this render besides the built-in ones: TTF, OTF, TTC, WOFF or WOFF2. A link must be https on an allowed host (FONT_HOSTS); a stylesheet link, such as a Google Fonts css2 link, brings every font it names. Links are fetched once and kept. The app's uploaded fonts are added too.",
            items: {
              oneOf: [
                {
                  type: "object",
                  required: ["url"],
                  properties: { url: { type: "string", format: "uri" }, sha256: { type: "string", pattern: "^[0-9a-f]{64}$", description: "Refuse the font unless its file has this SHA-256." } },
                },
                { type: "object", required: ["base64"], properties: { base64: { type: "string", description: "The font file itself." } } },
              ],
            },
          },
        },
      },
      Error: {
        type: "object",
        required: ["error"],
        properties: {
          error: { type: "string" },
          message: { type: "string" },
          diagnostics: {
            type: "array",
            items: {
              type: "object",
              properties: {
                message: { type: "string" },
                path: { type: "string" },
                range: { type: "object" },
                severity: { type: "string" },
              },
            },
          },
        },
      },
    },
  },
  paths: {
    "/health": {
      get: {
        tags: ["Health"],
        summary: "Health check",
        responses: { "200": { description: "Service is healthy", content: { "application/json": { schema: { type: "object", properties: { ok: { type: "boolean" } } } } } } },
      },
    },
    "/v1/fonts": {
      get: {
        tags: ["Fonts"],
        summary: "List available fonts",
        security: [{ bearerAuth: [] }],
        responses: {
          "200": { description: "Font families, weights and styles", content: { "application/json": { schema: { type: "object", properties: { fonts: { type: "array", items: { type: "object", properties: { family: { type: "string" }, weights: { type: "array", items: { type: "integer" } }, styles: { type: "array", items: { type: "string", enum: ["normal", "italic"] } } } } } } } } } },
          "401": { description: "Missing or invalid bearer key" },
        },
      },
    },
    "/v1/render": {
      post: {
        tags: ["Rendering"],
        summary: "Render a PDF or SVG",
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { "application/json": { schema: { $ref: "#/components/schemas/RenderRequest" } } },
        },
        responses: {
          "200": { description: "Rendered PDF or SVG", content: { "application/pdf": { schema: { type: "string", format: "binary" } }, "image/svg+xml": { schema: { type: "string" } } } },
          "400": { description: "Invalid request", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
          "401": { description: "Missing or invalid bearer key" },
          "413": { description: "Request body too large" },
          "415": { description: "Unsupported media type" },
          "429": { description: "The app reached its monthly cap" },
          "422": { description: "Typst compilation failed", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
          "502": { description: "A font link could not be fetched", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } },
          "504": { description: "Compilation timed out" },
        },
      },
    },
  },
};

const DOCS_DESCRIPTION = "Reference for the PDFlare HTTP API: render a PDF or SVG from a Typst template, list fonts, and manage apps, keys and usage.";

/** `origin` is the deployment's address, used for the canonical URL and link preview. */
export function scalarHtml(specUrl: string, origin = ""): string {
  const meta = origin ? { url: `${origin}/docs`, image: `${origin}/og.png`, imageAlt: PREVIEW_ALT } : {};
  const encodedUrl = specUrl.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>PDFlare API Reference</title>
${metaTags("PDFlare API Reference", DOCS_DESCRIPTION, meta)}
  </head>
  <body>
    <script
      id="api-reference"
      data-url="${encodedUrl}"
    ></script>
    <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference"></script>
  </body>
</html>`;
}
