import { resolveScreen } from "../../../atlas-service/screen-resolver.mjs";
import { useEffect, useState } from "react";

export type Revision = {
  product: string; branch: string; pr: string; sha: string; date: string;
  id: string; name: string; poster: string; video: string; changed: boolean;
  run: string;
};

function record(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
}

function label(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
    if (typeof value === "number") return String(value);
  }
  return "";
}

function media(...values: unknown[]) {
  const path = label(...values);
  if (!path || /[\u0000-\u001f\u007f]/.test(path) || /^[/\\]{2}/.test(path) || path.includes("\\")) return "";
  try {
    const parsed = new URL(path, "https://example.invalid");
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? path : "";
  } catch {
    return "";
  }
}

// History v1 indexes revisions by screen. Invert it once to reuse the inline run parser.
function screensByRun(value: unknown) {
  const result = new Map<string, { id: string }[]>();
  if (Array.isArray(value)) return result;
  for (const [id, chain] of Object.entries(record(value))) {
    if (!Array.isArray(chain)) continue;
    for (const runId of chain) {
      if (typeof runId !== "string") continue;
      const screens = result.get(runId);
      if (screens) screens.push({ id });
      else result.set(runId, [{ id }]);
    }
  }
  return result;
}

export type HistoryData = { rows: Revision[]; aliases: Map<string, string> };

export function historyData(value: unknown): HistoryData {
  const aliases = new Map(Object.entries(readHistoryAliases(value)));
  return { rows: readHistory(value), aliases };
}

export function useViewerHistory(enabled: boolean, revision: unknown) {
  const [data, setData] = useState<HistoryData>();
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    const embedded = historyData((window as Window & {__EXPO_EXPLORE_HISTORY__?: unknown}).__EXPO_EXPLORE_HISTORY__);
    if (embedded.rows.length) setData(embedded);
    else fetch("/api/history", { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then(value => { if (!controller.signal.aborted) setData(historyData(value)); })
      .catch(() => { if (!controller.signal.aborted) setData(historyData(null)); });
    return () => controller.abort();
  }, [enabled, revision]);
  return data;
}

export function revisionsFor(rows: Revision[], screen: string, aliases: Map<string,string> | undefined,
  app?: string | null, run?: string) {
  // A bookmarked capture may have aged out of both stores. Use the same
  // resolver as ingestion only when this server advertises a canonical index.
  const id = aliases?.size && (!app || app === "HeyLoLo")
    ? aliases.get(screen) ?? resolveScreen(screen)?.id ?? screen : screen;
  const product = app || rows.find(row => row.id === id && row.run === run)?.product
    || rows.find(row => row.id === id)?.product;
  return rows.filter(row => row.id === id && row.product === product);
}

export function readHistoryAliases(value: unknown): Record<string, string> {
  const root = record(value);
  const aliases: Record<string, string> = Object.create(null);
  for (const table of [root.canonicalIdByRawId, root.screenAliases, root.canonicalByRawId]) {
    if (!table || typeof table !== "object" || Array.isArray(table)) continue;
    for (const [rawId, canonicalId] of Object.entries(record(table))) {
      if (typeof canonicalId === "string" && canonicalId.trim()) {
        aliases[rawId] = canonicalId.trim();
        aliases[rawId.toLowerCase()] = canonicalId.trim();
      }
    }
  }
  if (root.canonicalByRawId) return aliases;
  const screens = root.screens;
  if (screens && typeof screens === "object" && !Array.isArray(screens)) {
    for (const [canonicalId, captures] of Object.entries(record(screens))) {
      aliases[canonicalId] = canonicalId;
      aliases[canonicalId.toLowerCase()] = canonicalId;
      if (!Array.isArray(captures)) continue;
      for (const entry of captures) {
        const sourceName = label(record(entry).sourceName);
        if (sourceName) {
          aliases[sourceName] = canonicalId;
          aliases[sourceName.toLowerCase()] = canonicalId;
        }
      }
    }
  }
  return aliases;
}

export function resolveCanonicalScreenId(
  rawId: string,
  aliases: Readonly<Record<string, string>>,
): string {
  const trimmed = rawId.trim();
  if (!trimmed) return rawId;
  const lower = trimmed.toLowerCase();
  if (aliases[trimmed]) return aliases[trimmed];
  if (aliases[lower]) return aliases[lower];
  return resolveScreen(trimmed)?.id ?? trimmed;
}

export function readHistory(value: unknown): Revision[] {
  const root = record(value);
  const runs = Array.isArray(value) ? value : root.runs;
  if (!Array.isArray(runs)) return [];
  const indexed = screensByRun(root.screenRevisions);
  const rows: Revision[] = [];
  const screensMap = root.screens;
  if (screensMap && typeof screensMap === "object" && !Array.isArray(screensMap)) {
    const runById = new Map<string, Record<string, unknown>>();
    for (const item of runs) {
      const run = record(item);
      const runId = label(run.id, run.runId);
      if (runId) runById.set(runId, run);
    }
    const titleById = new Map<string, string>();
    if (Array.isArray(root.screenMap)) {
      for (const entry of root.screenMap) {
        const s = record(entry);
        const id = label(s.id);
        const title = label(s.title);
        if (id && title) titleById.set(id, title);
      }
    }
    for (const [canonicalId, captures] of Object.entries(record(screensMap))) {
      if (!Array.isArray(captures)) continue;
      for (const item of captures) {
        const capture = record(item);
        const runId = label(capture.run, capture.runId);
        const run = runById.get(runId);
        if (!run) continue;
        const sha = label(run.sha, run.commitSha, run.gitCommit, run.commit, runId);
        if (!sha) continue;
        const changedScreens = Array.isArray(run.changedScreens) ? run.changedScreens : [];
        rows.push({
          id: canonicalId,
          sha,
          run: runId,
          name: titleById.get(canonicalId) || label(capture.title, capture.name, canonicalId),
          product: label(run.product, run.app, run.appName, "App"),
          branch: label(run.branch),
          pr: label(run.pr, run.prNumber, record(run.pullRequest).number).replace(/^#/, ""),
          date: label(run.date, run.createdAt, run.capturedAt, run.timestamp),
          poster: media(capture.poster, capture.screenshotUrl, capture.screenshot),
          video: media(capture.clip, capture.videoUrl, capture.video),
          changed: capture.changed === true || changedScreens.includes(canonicalId),
        });
      }
    }
    return rows.sort((a, b) => (Date.parse(a.date) || 0) - (Date.parse(b.date) || 0));
  }
  for (const item of runs) {
    const run = record(item);
    const sha = label(run.sha, run.commitSha, run.gitCommit, run.commit, run.id);
    const screens = Array.isArray(run.screens) ? run.screens : indexed.get(label(run.runId));
    if (!sha || !screens) continue;
    for (const entry of screens) {
      const screen = record(entry);
      const id = label(screen.id, screen.screenId);
      if (!id) continue;
      const clip = record(Array.isArray(screen.clips) ? screen.clips[0] : screen.clip);
      rows.push({
        id, sha, run: label(run.id, run.runId, sha), name: label(screen.name, screen.title, id),
        product: label(run.product, run.app, run.appName, "App"), branch: label(run.branch),
        pr: label(run.pr, run.prNumber, record(run.pullRequest).number).replace(/^#/, ""),
        date: label(run.date, run.createdAt, run.capturedAt, run.timestamp),
        poster: media(screen.poster, screen.screenshotUrl, screen.screenshot, clip.poster, clip.posterUrl),
        video: media(screen.videoUrl, screen.video, clip.url, clip.src, clip.path),
        changed: screen.changed === true || screen.status === "changed",
      });
    }
  }
  return rows.sort((a,b) => (Date.parse(a.date) || 0) - (Date.parse(b.date) || 0));
}

export function groupsFor(rows: Revision[], query: URLSearchParams) {
  const groups = new Map<string, Revision[]>();
  const filter = (key: string) => query.get(key)?.trim().toLowerCase() ?? "";
  const product = filter("product"), branch = filter("branch"), pr = filter("pr").replace(/^#/, "");
  const sha = filter("sha"), search = filter("q"), media = filter("media");
  for (const row of rows) {
    if (!row.product.toLowerCase().includes(product) || !row.branch.toLowerCase().includes(branch)
      || (pr && row.pr !== pr) || !row.sha.toLowerCase().startsWith(sha)
      || !(row.name + " " + row.id).toLowerCase().includes(search)
      || (media === "motion" && !row.video) || (media === "changed" && !row.changed)) continue;
    const key = JSON.stringify([row.product, row.id]);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.values()];
}

export function revisionKeys(rows: Revision[]) {
  const seen = new Set<string>(), repeated = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.sha)) repeated.add(row.sha);
    seen.add(row.sha);
  }
  const counts = new Map<string, number>();
  return rows.map(row => {
    const base = repeated.has(row.sha) ? row.run : row.sha;
    const n = counts.get(base) ?? 0;
    counts.set(base, n + 1);
    return n === 0 ? base : `${base}#${n + 1}`;
  });
}

export function windowRange(count: number, left: number, width: number, pitch: number) {
  const start = Math.max(0, Math.floor(left / pitch) - 2);
  return [start, Math.min(count, Math.ceil((left + width) / pitch) + 2)] as const;
}

export const clearedPair = { runA: "", runB: "", t: "", mode: "" };
export const clearedScreen = { ...clearedPair, screen: "", app: "" };
export const clearedFilters = { product: "", branch: "", pr: "", sha: "", q: "", media: "" };

export function historyUrl(href: string, patch: Record<string,string>) {
  const url = new URL(href);
  for (const [key,value] of Object.entries(patch)) {
    if (value) url.searchParams.set(key,value);
    else url.searchParams.delete(key);
  }
  return url;
}

export function useHistoryQuery() {
  const [query, setQuery] = useState(() => new URLSearchParams(window.location.search));
  useEffect(() => {
    const sync = () => setQuery(new URLSearchParams(window.location.search));
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  const update = (patch: Record<string,string>, replace = false) => {
    const url = historyUrl(window.location.href, patch);
    window.history[replace ? "replaceState" : "pushState"](window.history.state, "", url);
    setQuery(url.searchParams);
  };
  return {query, update};
}
