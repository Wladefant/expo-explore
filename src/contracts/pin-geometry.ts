export function normalizedPoint(x: number, y: number, rect: Pick<DOMRect, "left" | "top" | "width" | "height">) {
  const xNorm = (x - rect.left) / rect.width;
  const yNorm = (y - rect.top) / rect.height;
  if (xNorm >= 0 && xNorm <= 1 && yNorm >= 0 && yNorm <= 1) return { xNorm, yNorm };
}

export function videoPoint(seconds: number, fps?: number) {
  const timeMs = Math.round(seconds * 1000);
  return fps && fps > 0 ? { timeMs, frameIndex: Math.floor(seconds * fps + 1e-6) } : { timeMs };
}
