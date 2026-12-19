import { startViewerServer } from "./viewer-server.js";

const catalog = process.env.EXPLORE_CATALOG;
await startViewerServer({
  root: process.env.EXPLORE_ROOT ?? "/data",
  ...(catalog ? { catalog } : {}),
  publicOrigin: process.env.EXPLORE_ORIGIN ?? "https://atlas.wladefant.de",
  port: 4310,
});
