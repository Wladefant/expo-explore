import { registry, resolveScreen, isBatchScreen } from "../../atlas-service/screen-resolver.mjs";
import { isHeyLoLo } from "../../atlas-service/topology.mjs";
import type { ExploreMap, HistoryIndex } from "../types.js";

export type Publication = {
  runs: { id: string; timestamp: string; commit?: string; product?: string; repository?: string;
    branch?: string; pr?: number; changedScreens?: string[] }[];
  screens: Record<string, { run: string; sourceName?: string; title?: string; poster?: string; clip?: string }[]>;
};
type Capture = { id: string; name: string; sourceName?: string; poster?: string; video?: string; changed?: boolean };
type Run = { runId: string; timestamp: string; commitSha: string; product: string;
  branch?: string | undefined; prNumber?: number | undefined; screens: Capture[] };

function productName(product?: string, repository?: string) {
  if ((!repository || repository === "Wladefant/heylolo-app") &&
      (!product || /^(?:com\.wladefant\.heylolo(?:\.dev)?|ai\.heylolo\.app|heylolo)$/i.test(product))) return "HeyLoLo";
  return product || repository || "App";
}

// The rich publication includes screenshot imports which have no phone catalog in v1.
export function viewerHistory(publication: Publication | undefined, fallback: HistoryIndex | undefined,
  maps: { map: ExploreMap; buildId?: string }[], requestedScreen?: string | null, workspaceName?: string) {
  const aliases = new Map<string, string>();
  for (const screen of registry) {
    for (const key of [screen.id, ...screen.aliases]) aliases.set(key, screen.id);
    if (screen.route && !aliases.has(screen.route)) aliases.set(screen.route, screen.id);
  }
  if (requestedScreen) {
    const screen = resolveScreen(requestedScreen);
    if (screen) aliases.set(requestedScreen, screen.id);
  }
  const byRun = new Map<string, Run>();
  const add = (run: Run, raw: string, media: Partial<Capture>, source?: string) => {
    const known = run.product === "HeyLoLo";
    // Publications can predate registry corrections. Re-resolve the original capture first.
    const screen = known ? (source ? resolveScreen(source) : undefined) ?? resolveScreen(raw) : undefined;
    const id = screen?.id ?? raw;
    if (known) {
      if (!source || !aliases.has(raw)) aliases.set(raw, id);
      if (source) aliases.set(source, id);
    }
    run.screens.push({ ...media, ...(source && {sourceName:source}), id, name: screen?.title || media.name || id });
  };
  if (publication?.runs.length) {
    const changes = new Map<string, Set<string>>();
    for (const run of publication.runs) {
      if (byRun.has(run.id)) throw new Error("Duplicate Atlas run");
      byRun.set(run.id, { ...run, runId: run.id, timestamp: run.timestamp, commitSha: run.commit || run.id,
        product: productName(run.product, run.repository), branch: run.branch, prNumber: run.pr, screens: [] });
      changes.set(run.id, new Set(run.changedScreens));
    }
    for (const [raw, captures] of Object.entries(publication.screens)) {
      for (const capture of captures) {
        const run = byRun.get(capture.run);
        if (!run) throw new Error("Unknown Atlas capture run");
        add(run, raw, { name: capture.title || raw, poster: capture.poster || "", video: capture.clip || "",
          changed: changes.get(run.runId)!.has(raw) }, capture.sourceName);
      }
    }
  } else if (fallback) {
    for (const run of fallback.runs) byRun.set(run.runId, { ...run, product: productName(run.product), screens: [] });
    for (const [raw, chain] of Object.entries(fallback.screenRevisions ?? {})) {
      for (const id of chain) add(byRun.get(id)!, raw, {});
    }
  }
  for (const {map, buildId} of maps) {
    const { run } = map;
    if (!isHeyLoLo(map) && !/heylolo|elumi/i.test(workspaceName ?? "") && !byRun.has(run.id)
      && !map.screens.some(s => isBatchScreen(s.id))) continue;
    const screens = map.screens.length ? map.screens : map.artifacts.filter(a => a.kind === "screenshot")
      .map(a => ({ id: a.id, title: a.path.split("/").at(-1)!, route: undefined }));
    if (!screens.length) continue;
    const entry = byRun.get(run.id) ?? { runId: run.id, timestamp: run.createdAt,
      commitSha: run.build.gitCommit || run.id, product: "HeyLoLo", screens: [] };
    byRun.set(run.id, entry);
    const artifacts = new Map(map.artifacts.map(a => [a.id, a]));
    const observations = new Map(map.observations.map(o => [o.id, o]));
    const videos = new Map(map.artifacts.filter(a => a.kind === "video").map(a => [a.path, a]));
    const url = (artifact?: ExploreMap["artifacts"][number]) => {
      if (!artifact) return "";
      const root = buildId ? "/api/builds/" + encodeURIComponent(buildId) : "/api";
      return root + "/artifacts/" + artifact.path.replaceAll("\\", "/").split("/").map(encodeURIComponent).join("/") +
        "?sha256=" + encodeURIComponent(artifact.sha256);
    };
    const published = new Set(entry.screens.map(s => s.id));
    for (const screen of screens) {
      const match = entry.product === "HeyLoLo" && (resolveScreen(screen.id)
        ?? resolveScreen(screen.route ?? "") ?? resolveScreen(screen.title));
      const id = match ? match.id : screen.id;
      if (match) aliases.set(screen.id, id);
      const still = "observationIds" in screen ? screen.observationIds.map(key => observations.get(key))
        .filter(o => o?.screenshotArtifactId).sort((a,b) => b!.capturedAt.localeCompare(a!.capturedAt))[0]?.screenshotArtifactId
        : screen.id;
      const clip = "clips" in screen ? screen.clips?.at(-1)?.src : undefined;
      const poster = url(artifacts.get(still ?? ""));
      const video = url(videos.get(clip ?? ""));
      if (!published.has(id)) add(entry, id, { name: screen.title, poster, video });
      else {
        const capture = entry.screens.find(s => s.id === id)!;
        capture.poster ||= poster;
        capture.video ||= video;
      }
    }
  }
  const runs = [...byRun.values()].sort((a,b) => a.timestamp.localeCompare(b.timestamp));
  if (!runs.length) return fallback;
  const chains = new Map<string, string[]>();
  const screens = new Map<string, Publication["screens"][string]>();
  const metadata = runs.map(({screens: captures, ...run}) => {
    for (const {id, name, video, ...media} of captures) {
      const group = screens.get(id) ?? [];
      group.push({...media, run: run.runId, title: name, clip: video || ""});
      screens.set(id, group);
      const chain = chains.get(id) ?? [];
      if (chain.at(-1) !== run.runId) chain.push(run.runId);
      chains.set(id, chain);
    }
    return { ...run, id: run.runId };
  });
  const canonicalByRawId = Object.fromEntries(aliases);
  return { ...publication, runs: metadata, screens: Object.fromEntries(screens),
    canonicalByRawId, canonicalIdByRawId: canonicalByRawId, screenAliases: canonicalByRawId,
    screenRevisions: Object.fromEntries(chains) };
}
