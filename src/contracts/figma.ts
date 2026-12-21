export type ReviewEnrichment = {
  screens?: Record<string, { figmaImage?: string }>;
};

export type FigmaHistory = {
  screens?: Record<string, { sourceName?: string; poster?: string }[]>;
};

export function publishedFigmaImage(value: unknown) {
  return typeof value === "string" &&
    /^\/blobs\/sha256\/[a-f0-9]{64}\.webp$/.test(value)
    ? value
    : undefined;
}

export function figmaReference(
  id: string,
  nodes: string[],
  enrichment: ReviewEnrichment,
  history: FigmaHistory,
) {
  const explicit = publishedFigmaImage(enrichment.screens?.[id]?.figmaImage);
  if (explicit) return explicit;
  const chain = history.screens?.[id];
  if (!Array.isArray(chain)) return;
  for (const node of nodes) {
    const pattern = new RegExp(
      "(?:^|/|__|row-)" + node.replace("-", "[-:]") + "(?:__|\\.|$)",
    );
    const match = [...chain]
      .reverse()
      .find(
        (c) =>
          pattern.test(c.sourceName ?? "") && publishedFigmaImage(c.poster),
      );
    if (match) return match.poster;
  }
}
