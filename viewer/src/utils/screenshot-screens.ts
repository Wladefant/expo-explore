import type { ExploreMap } from "./model";

// Project orphan screenshots for inspection without writing observations back
// into the capture or treating inferred navigation as measured coverage.
export function withScreenshotScreens(map: ExploreMap): ExploreMap {
  if (map.screens.length || map.run.id.startsWith("public:")) return map;
  const screenshots = map.artifacts.filter((a) => a.kind === "screenshot");
  if (!screenshots.length) return map;
  const result: ExploreMap = {
    ...map,
    screens: [],
    variants: [],
    observations: [],
  };
  for (const artifact of screenshots) {
    const { id, createdAt } = artifact;
    const title =
      artifact.path
        .split("/")
        .pop()
        ?.replace(/\.[^.]+$/, "") || id;
    const observationId = "still-" + id;
    const variantId = "variant-" + id;
    const seen = {
      firstSeenAt: createdAt,
      lastSeenAt: createdAt,
      observationIds: [observationId],
    };
    result.screens.push({
      id,
      title,
      ...seen,
      start: false,
      terminal: false,
      visits: 1,
      depth: 0,
      variantIds: [variantId],
      elementIds: [],
    });
    result.variants.push({ id: variantId, screenId: id, key: id, ...seen });
    result.observations.push({
      id: observationId,
      screenId: id,
      variantId,
      capturedAt: createdAt,
      surfaceScope: "app",
      elementIds: [],
      elements: [],
      screenshotArtifactId: id,
      fingerprints: { combined: artifact.sha256 },
    });
  }
  return result;
}

/** Project missing Atlas screens into the viewer only. Never change recorded coverage or transitions. */
export function withAtlasScreens(map: ExploreMap, history: import("../hooks/history").HistoryData): ExploreMap {
  const present = new Set(map.screens.map(s => history.aliases.get(s.id) ?? s.id));
  const latest = new Map<string, import("../hooks/history").Revision>();
  for (const row of history.rows) {
    if (row.product === "HeyLoLo" && !present.has(row.id) && /^\/blobs\/sha256\/[a-f0-9]{64}\.webp$/.test(row.poster)) {
      latest.set(row.id, row);
    }
  }
  if (!latest.size) return map;
  const artifacts = [...latest.values()].map(row => ({
    id: row.id, kind: "screenshot" as const, path: row.name + ".webp", createdAt: row.date,
    sha256: row.poster.slice(-69,-5), mimeType: "image/webp", publicUrl: row.poster,
  }));
  const extra = withScreenshotScreens({...map, screens: [], artifacts});
  return {
    ...map, screens: [...map.screens,...extra.screens], variants: [...map.variants,...extra.variants],
    observations: [...map.observations,...extra.observations], artifacts: [...map.artifacts,...artifacts],
  };
}
