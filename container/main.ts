// Container entry point: starts the compiler, then listens.

import { Renderer, renderServer } from "./server.ts";

const renderer = new Renderer({ workspace: process.env.WORKSPACE ?? "/srv/project", fontDirs: (process.env.FONT_DIRS ?? "/srv/fonts").split(":") });
await renderer.start();
renderServer(renderer).listen(Number(process.env.PORT ?? 8080));
