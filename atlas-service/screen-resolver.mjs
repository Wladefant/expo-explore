import { readFileSync } from "node:fs";

export const registry = JSON.parse(
  readFileSync(
    new URL(
      "../phone-atlas/apps/heylolo-screen-registry.json",
      import.meta.url,
    ),
    "utf8",
  ),
);
export const screenMap = registry.map(
  ({ id, title, route, order, flow, parentIds }) => ({
    id,
    title,
    route,
    order,
    flow,
    parentIds,
  }),
);

const names = new Map(),
  nodes = new Map(),
  routes = new Map(),
  prefixes = new Map();
for (const screen of registry) {
  // A shared route identifies the entry screen unless a capture specifies a substate.
  if (screen.route && !routes.has(screen.route.toLowerCase()))
    routes.set(screen.route.toLowerCase(), screen);
  for (const key of [screen.id, ...screen.aliases]) {
    const index = key.startsWith("/") ? routes : names;
    if (index.has(key)) throw new Error("Duplicate screen alias " + key);
    index.set(key, screen);
  }
  for (const node of screen.figmaNodes ?? []) nodes.set(node, screen);
  for (const prefix of screen.patterns) prefixes.set(prefix, screen);
}

// Peel only known QA decorations. Check each intermediate name so that
// numbered aliases (notably 05-voice) win over the generic voice screen.
export function normalizeKey(raw) {
  let key = raw;
  while (!names.has(key)) {
    const trimmed = key.replace(
      /-(?:t\d+|v\d+|before|after|clean|fixed|miss|\d{8}t\d+z)$/,
      "",
    );
    if (trimmed !== key) {
      key = trimmed;
      continue;
    }
    // Some historical labels include a meaningful device or QA prefix.
    if (
      /^(?:dev|private-dev|qa|phone|tablet|native)-/.test(key) &&
      matchPattern(key)
    )
      break;
    const next = key.replace(
      /^(?:(?:batch|step|run|variant|b)-?\d+[a-z]?\d*|20\d{2}-\d{2}-\d{2}|20\d{6}t\d{6}z?|[a-f0-9]{8}|b\d+(?:p\d+[a-z]?)?|s\d+[a-z]?|a\d+[a-z]?|p\d+[a-z]?|\d+(?:[a-z]\d*)?|pr\d+|issue\d+|owner\d+|pf|phone-dev|private-dev|dev|qa|revyl|local|live|native|original|verified|verify|fresh|clean|phone|tablet|wave\d+[a-z]?|alert|cycle|c\d+|w\d+[a-z]?|interim|before|after|screen|de|en|german|english|tabs|parked|settled|back-to|returned-to|heylolo)-/,
      "",
    );
    if (next === key) break;
    key = next;
  }
  return key;
}

export function isCompetitor(source) {
  return /(^|[\\/])(competitor-[^\\/]+|competitors)[\\/]/i.test(source);
}

export function resolveScreen(source) {
  const path = source.replaceAll("\\", "/").toLowerCase();
  if (isCompetitor(path)) return;
  const route = "/" + path.replace(/^\//, "").split(/[?#]/)[0];
  if (routes.has(route)) return routes.get(route);
  if (route.startsWith("/(child)/")) {
    const parent = route.slice(0, route.lastIndexOf("/") + 1);
    const match = registry.find((s) => s.route?.startsWith(parent + "["));
    if (match) return match;
  }
  const stem = path
    .split("/")
    .pop()
    .replace(/\.(png|webp|jpe?g|mov|mkv|mjpeg|mjpg|mp4)$/, "")
    .replace(/--\d+$/, "");
  const node = stem.match(/(?:^row-|^|__)(\d+)[-:](\d+)(?:__|$)/);
  if (node) return nodes.get(node[1] + "-" + node[2]);

  const raw = stem.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const key = normalizeKey(raw);
  const exact = names.get(key) ?? prefixes.get(key);
  if (exact) return exact;
  return matchPattern(key);
}

function matchPattern(key) {
  // Match complete tokens, longest first, so usage-limits beats usage.
  for (
    let end = key.lastIndexOf("-");
    end > 0;
    end = key.lastIndexOf("-", end - 1)
  ) {
    const match = prefixes.get(key.slice(0, end));
    if (match) return match;
  }
}

export function isHeyLoLo(product, repository) {
  return !(
    (repository && repository !== "Wladefant/heylolo-app") ||
    (product &&
      ![
        "com.wladefant.heylolo.dev",
        "com.wladefant.heylolo",
        "ai.heylolo.app",
      ].includes(product))
  );
}

export function canonicalCapture(capture, product, repository) {
  if (!isHeyLoLo(product, repository)) return capture;
  const sourceName = capture.sourceName ?? capture.name;
  const screen = resolveScreen(sourceName);
  if (!screen) {
    if (!capture.sourceName) return capture;
    // A retired alias must not leave a stale identity on subsequent rebuilds.
    const { sourceName: original, flow, order, ...media } = capture;
    return { ...media, name: original };
  }
  return {
    ...capture,
    sourceName,
    name: screen.id,
    order: screen.order,
    flow: screen.flow,
  };
}
