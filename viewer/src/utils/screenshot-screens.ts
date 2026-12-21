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
