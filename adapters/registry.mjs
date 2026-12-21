import { mobile } from "./mobile/index.mjs";
import { web } from "./web/index.mjs";

function frameless(surfaceType) {
  return {
    surfaceType,
    normalizeKey: (raw) => surfaceType + "/" + raw,
    detectFrame: () => "frameless",
    capture(row) {
      const canonicalId = row.canonicalId ?? this.normalizeKey(row.name);
      return {
        ...row,
        surfaceType,
        canonicalId,
        name: canonicalId,
        routeOrUrl: row.routeOrUrl ?? row.name,
        frame: "frameless",
        metadata: row.metadata ?? {},
      };
    },
    async ingestRun() {
      throw new Error("No file importer for " + surfaceType);
    },
  };
}

const adapters = new Map(
  [mobile, web, frameless("desktop"), frameless("component")].map((adapter) => [
    adapter.surfaceType,
    adapter,
  ]),
);

/** @returns {import("./types.mjs").SurfaceAdapter} */
export function resolveAdapter(type = "mobile") {
  const adapter = adapters.get(type);
  if (!adapter) throw new Error("Unknown surface adapter: " + type);
  return adapter;
}

export function historyCapture(row, product, repository) {
  const adapter = resolveAdapter(row.surfaceType);
  return adapter.capture(row, { product, repository });
}
