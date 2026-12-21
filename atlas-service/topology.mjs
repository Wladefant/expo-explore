// Route hints are presentation only. Never count them as recorded actions or coverage.
const flows = [
  [
    "Public & Onboarding",
    /public|welcome|sign in|sign up|login|onboard|forgot password|register/,
  ],
  ["Child Home & Voice/Chat", /child home|voice mode|chat|conversation|^home$/],
  [
    "Stories / Melody / Build Games / Explorer",
    /stor(y|ies)|melod|game|explor|vocab|quiz|music/,
  ],
  [
    "Collections & Child Settings",
    /collection|setting|avatar|picture|interest|theme|choose voice|friend/,
  ],
  [
    "Parent PIN & Parent Dashboard",
    /parent|dashboard|family|daily summary|companion|pin/,
  ],
  [
    "Paywall / Subscription & Safety / GDPR",
    /paywall|subscri|safety|gdpr|privacy|premium|trial|upgrade|downgrade|delete account|cancel complete|restricted topic|flagged/,
  ],
  ["Other captures", /./],
  ["Web pages", /./],
];

function classify(screen) {
  const name = [screen.route, screen.title, screen.id]
    .filter(Boolean)
    .join(" ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (screen.surfaceType && screen.surfaceType !== "mobile")
    return { id: screen.id, name, lane: screen.surfaceType === "web" ? 7 : 6, hub: false };
  const lane =
    [5, 0, 4, 2, 3, 1].find((i) => flows[i][1].test(name)) ??
    (name.includes("child") ? 1 : 6);
  const hub = [
    /welcome/,
    /child (tabs )?home|^home\b/,
    /explorer/,
    /collection/,
    /dashboard|parent home/,
    /subscription/,
    /$^/,
  ][lane].test(name);
  return { id: screen.id, name, lane, hub };
}

export function isHeyLoLo(map) {
  if (map.run.platform === "web") return false;
  return (
    /heylolo|elumi/i.test([map.run.bundleId, map.run.name].join(" ")) ||
    map.screens.some((s) =>
      /\((child|parent)\)|child[-_ ]home|parent[-_ ]gate/i.test(
        s.route || s.id,
      ),
    )
  );
}

export function topology(screens, connections, width, height) {
  const nodes = screens
    .map(classify)
    .sort(
      (a, b) =>
        a.lane - b.lane ||
        Number(b.hub) - Number(a.hub) ||
        a.name.localeCompare(b.name, "en") ||
        a.id.localeCompare(b.id, "en"),
    );
  const ids = new Set(nodes.map((n) => n.id));
  const edges = new Map();
  function link(from, to, inferred = true) {
    if (!ids.has(from) || !ids.has(to) || from === to) return;
    const key = JSON.stringify([from, to]);
    if (!edges.has(key)) edges.set(key, { from, to, inferred });
  }
  for (const { from, to } of connections) link(from, to, false);
  const lanes = flows.map((_, i) => nodes.filter((n) => n.lane === i));
  const home = lanes[1].find((n) => n.hub)?.id;
  const gate = lanes[4].find((n) => /parent (gate|pin)/.test(n.name))?.id;
  const dashboard = lanes[4].find((n) => n.hub)?.id;
  const settings = lanes[4].find((n) => /parent settings/.test(n.name))?.id;
  const positions = new Map();
  let row = 0;
  for (const [i, lane] of lanes.entries()) {
    if (!lane.length) continue;
    const root = lane[0].id;
    for (const [col, node] of lane.entries()) {
      positions.set(node.id, {
        x: col * (width + 128),
        y: row * (height + 124),
        label: flows[i][0],
        first: !col,
      });
      if (i >= 6) continue;
      if (i === 4 && node.id === gate) link(home, gate);
      else if (i === 4 && node.id === dashboard) link(gate ?? home, dashboard);
      else if (i === 5)
        link(settings ?? dashboard ?? gate ?? home ?? root, node.id);
      else if (i === 2 || i === 3) link(home ?? root, node.id);
      else link(root, node.id);
      if (home && /collections|voice mode|explorer/.test(node.name))
        link(node.id, home);
      if (i === 0 && /onboard|sign in/.test(node.name)) link(node.id, home);
    }
    row++;
  }
  return { positions, edges: [...edges.values()] };
}
