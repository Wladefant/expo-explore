import { check, viewport } from "./types.mjs";

export function pinthreadSurfaceAnchor({
  surfaceType,
  viewport: size,
  routeOrUrl,
  canonicalId,
  runId,
  beforeRunId,
  afterRunId,
  xPct,
  yPct,
  timestampMs,
}) {
  check(
    ["mobile", "web", "desktop", "component"].includes(surfaceType),
    "invalid surface",
  );
  check(
    [
      runId,
      routeOrUrl,
      canonicalId,
      beforeRunId ?? runId,
      afterRunId ?? runId,
    ].every((id) => typeof id === "string" && id.trim()),
    "missing identity",
  );
  check(
    [xPct, yPct].every((n) => Number.isFinite(n) && n >= 0 && n <= 1),
    "invalid coordinates",
  );
  check(
    timestampMs === undefined ||
      (Number.isSafeInteger(timestampMs) && timestampMs >= 0),
    "invalid timestamp",
  );
  return {
    surfaceType,
    viewport: viewport(size),
    routeOrUrl,
    canonicalId,
    runId,
    xPct,
    yPct,
    ...(timestampMs !== undefined && { timestampMs }),
    ...(beforeRunId && { beforeRunId }),
    ...(afterRunId && { afterRunId }),
  };
}

export function toPinthreadAnchor(
  surface,
  { selector, left, top, width, height, viewportWidth },
) {
  const {
    xPct: x,
    yPct: y,
    routeOrUrl: text,
  } = pinthreadSurfaceAnchor(surface);
  check(
    typeof selector === "string" &&
      selector.trim() &&
      [left, top].every(Number.isFinite) &&
      [width, height, viewportWidth].every((n) => Number.isFinite(n) && n > 0),
    "invalid media bounds",
  );
  return {
    selector,
    text,
    x,
    y,
    width: 0,
    height: 0,
    pageX: left + x * width,
    pageY: top + y * height,
    viewportWidth,
  };
}
