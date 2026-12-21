type Screen = { id: string; title?: string; route?: string; surfaceType?: string };
type Connection = { from: string; to: string };
export function isHeyLoLo(map: {
  run: { name: string; bundleId?: string; platform?: string };
  screens: Screen[];
}): boolean;
export function topology(
  screens: Screen[],
  connections: Connection[],
  width: number,
  height: number,
): {
  positions: Map<
    string,
    { x: number; y: number; label: string; first: boolean }
  >;
  edges: (Connection & { inferred: boolean })[];
};
