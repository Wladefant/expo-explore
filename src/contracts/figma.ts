export type ReviewEnrichment = {
  screens?: Record<string, { figmaImage?: string }>;
};

export type FigmaHistory = {
  screens?: Record<string, { sourceName?: string; poster?: string }[]>;
};

export function figmaReference(
  id: string,
  nodes: string[],
  enrichment: ReviewEnrichment,
  history: FigmaHistory,
) {
  const valid = (value?: string) =>
    value && /^\/blobs\/sha256\/[a-f0-9]{64}\.webp$/.test(value)
      ? value
      : undefined;
  const explicit = valid(enrichment.screens?.[id]?.figmaImage);
  if (explicit) return explicit;
  const chain = history.screens?.[id];
  if (!Array.isArray(chain)) return;
  for (const node of nodes) {
    const pattern = new RegExp(
      "(?:^|/|__|row-)" + node.replace("-", "[-:]") + "(?:__|\\.|$)",
    );
    const match = [...chain]
      .reverse()
      .find((c) => pattern.test(c.sourceName ?? "") && valid(c.poster));
    if (match) return match.poster;
  }
}
