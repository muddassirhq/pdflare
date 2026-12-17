# Render service container: Node with the native Typst compiler, the fonts from fonts.json, no network at run time.
FROM node:22-slim

WORKDIR /srv/app
COPY container/package.json container/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY fonts.json scripts/fetch-fonts.ts ./
RUN node fetch-fonts.ts /srv/fonts fonts.json && mkdir -p /srv/project

COPY container/protocol.ts container/fonts.ts container/compile.ts container/server.ts container/main.ts ./

ENV NODE_ENV=production PORT=8080 FONT_DIRS=/srv/fonts WORKSPACE=/srv/project
USER node
EXPOSE 8080
CMD ["node", "main.ts"]
