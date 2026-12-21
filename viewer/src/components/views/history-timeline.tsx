import { isHeyLoLo } from "../../../../atlas-service/topology.mjs";
import { withScreenshotScreens } from "../../utils/screenshot-screens";
import { useEffect, useMemo, useRef } from "react";
import { clearedFilters, clearedPair, clearedScreen, groupsFor, type HistoryData, revisionsFor, type Revision, type useHistoryQuery } from "../../hooks/history";
import type { ViewerWorkspace } from "../../utils/build-diff";
import { artifactUrl, indexMap, type MapIndex, type ExploreMap } from "../../utils/model";
import { primaryScreenshotForScreen } from "../../utils/screen-images";
import { screenLabel } from "../../utils/screen-path";
import { RevisionComparison } from "../compare/revision-comparison";
import { HistoryStrip } from "./screens-filmstrip";
import "./history.css";

type Navigation = ReturnType<typeof useHistoryQuery>;

export function HistoryTimeline({history,map,index,workspace,changed,query,update}: Navigation & {
  history: HistoryData | undefined;
  workspace: ViewerWorkspace | undefined;
  map: ExploreMap; index: MapIndex; changed: ReadonlyMap<string,unknown> | undefined;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const remote = history?.rows;
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  const rows = useMemo(() => {
    if (history?.aliases.size) return history.rows;
    // A partial history index may omit the current capture. Join on both
    // identifiers so an older revision never borrows a newer run's media.
    const builds = [{run: map.run, screens: map.screens, index, buildId: undefined as string | undefined}];
    for (const [buildId, build] of Object.entries(workspace?.builds ?? {})) {
      if (build.map.run.id === map.run.id) continue;
      const source = withScreenshotScreens(build.map);
      builds.push({...source, index: indexMap(source), buildId});
    }
    const key = (run: string, id: string) => JSON.stringify([run, id]);
    const local = new Map<string, Revision>();
    const product = remote?.find(row => row.run === map.run.id)?.product || map.run.bundleId || map.run.name;
    for (const {run, screens, index, buildId} of builds) {
      const videos = new Map([...index.artifacts.values()].filter(a => a.kind === "video").map(a => [a.path, a]));
      for (const screen of screens) {
        const clip = screen.clips?.at(-1);
        local.set(key(run.id, screen.id), {
          product, run: run.id, sha: run.build.gitCommit || run.id, date: run.createdAt,
          branch: "", pr: "", id: screen.id, name: screenLabel(screen, index),
          poster: artifactUrl(primaryScreenshotForScreen(screen, index), buildId) ?? "",
          video: clip ? artifactUrl(videos.get(clip.src), buildId) ?? "" : "",
          changed: !buildId && !!changed?.has(screen.id),
        });
      }
    }
    const rows = (remote ?? []).map(row => {
      const capture = local.get(key(row.run, row.id));
      if (!capture) return row;
      local.delete(key(row.run, row.id));
      return {
        ...row, name: row.name === row.id ? capture.name : row.name,
        video: row.video || capture.video, poster: row.poster || capture.poster,
        changed: row.changed || capture.changed,
      };
    });
    if (!remote?.length || isHeyLoLo(map)) rows.push(...local.values());
    return rows.sort((a,b) => Date.parse(a.date) - Date.parse(b.date));
  }, [history,remote,map,index,workspace,changed]);
  const filtersKey = new URLSearchParams(Object.keys(clearedFilters).map(key => [key, query.get(key) ?? ""])).toString();
  const groups = useMemo(() => groupsFor(rows,new URLSearchParams(filtersKey)), [rows,filtersKey]);
  const summary = useMemo(() => {
    const matches = groups.flat();
    return `${groups.length} screens · ${new Set(matches.map(row => row.run)).size} runs · ${matches.length.toLocaleString()} revisions`;
  }, [groups]);
  const screen = query.get("screen"), app = query.get("app");
  // Filters find a screen. Keep its full history available even when searching for a single SHA.
  const selected = useMemo(() => {
    if (!screen) return undefined;
    const revisions = revisionsFor(rows, screen, history?.aliases, app, map.run.id);
    return revisions.length ? revisions : undefined;
  }, [screen,app,rows,map.run.id,history]);
  const close = () => update({...clearedScreen,...clearedFilters,view:""});
  const filters = {product:"Product / App", branch:"Branch", pr:"PR number", sha:"Commit SHA", q:"Screen name or ID"};
  return (
    <dialog className="history-view" ref={dialog} aria-label="History and screen evolution"
      onCancel={event => {event.preventDefault(); close();}}>
      <header className="history-row">
        <h2>History &amp; evolution</h2>
        <span>{remote === undefined ? "Loading history…" : remote.length || workspace ? summary : "Current run only"}</span>
        <a href={"?view=pr&pr=" + encodeURIComponent(query.get("pr") ?? "")}>PR review</a>
        <button onClick={close}>Close</button>
      </header>
      <div className="history-row">
        {Object.entries(filters).map(([field,label]) => <input key={field} type="search" aria-label={label} placeholder={label}
          value={query.get(field) ?? ""} onChange={event => update({...clearedScreen,[field]:event.target.value},true)} />)}
        <select aria-label="Media type" value={query.get("media") ?? ""}
          onChange={event => update({...clearedScreen,media:event.target.value},true)}>
          <option value="">All</option><option value="motion">Animations Only</option><option value="changed">Changed Only</option>
        </select>
        <button onClick={() => update({...clearedFilters,...clearedScreen})}>Reset</button>
      </div>
      {selected ? <>
        <div className="history-row">
          <button onClick={() => update(clearedScreen)}>All screens</button>
        </div>
        <RevisionComparison selected={selected} current={map.run.id} {...{query,update}} />
      </> : <>
        {screen && remote && <p>Screen unavailable in this history.</p>}
        {groups.length ? <HistoryStrip key="catalog" rows={groups.map(group => group.at(-1)!)} caption={row => row.name}
          badge={() => ""} pick={i => {
            const row = groups[i]![0]!;
            update({...clearedPair,screen:row.id,app:row.product});
          }} /> : <p>No matching screens. Try clearing filters.</p>}
      </>}
    </dialog>
  );
}
