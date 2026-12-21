import { isHeyLoLo } from "../../../../atlas-service/topology.mjs";
import { withScreenshotScreens } from "../../utils/screenshot-screens";
import { useEffect, useMemo, useRef, useState } from "react";
import { clearedFilters, clearedPair, clearedScreen, groupsFor, readHistory, readHistoryAliases, resolveCanonicalScreenId, revisionKeys, type Revision, type useHistoryQuery } from "../../hooks/history";
import type { ViewerWorkspace } from "../../utils/build-diff";
import { artifactUrl, indexMap, type MapIndex, type ExploreMap } from "../../utils/model";
import { primaryScreenshotForScreen } from "../../utils/screen-images";
import { screenLabel } from "../../utils/screen-path";
import { ScreenshotImage } from "../shared/screenshot-image";
import { HistoryStrip } from "./screens-filmstrip";
import "./history.css";

type Navigation = ReturnType<typeof useHistoryQuery>;

function Media({row, time, duration}: {
  row: Revision; time: number; duration: (ms: number) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    if (video.current?.readyState) video.current.currentTime = time / 1000;
  }, [time]);
  if (row.video) return <video ref={video} controls muted playsInline src={row.video} poster={row.poster}
    onLoadedMetadata={({currentTarget}) => {
      currentTarget.currentTime = time / 1000;
      if (Number.isFinite(currentTarget.duration)) duration(Math.round(currentTarget.duration * 1000));
    }} />;
  return row.poster ? <ScreenshotImage src={row.poster} alt={row.name} /> : <span>No capture</span>;
}

function Capture(props: Parameters<typeof Media>[0]) {
  const { row } = props;
  if (row.surfaceType !== "web") return <Media {...props} />;
  return <div className="history-browser">
    <div><span title={row.routeOrUrl}>{row.routeOrUrl}</span><b>{row.viewport}</b></div>
    <Media {...props} />
  </div>;
}

function Comparison({a,b,query,update}: Navigation & {a: Revision; b: Revision}) {
  const [split,setSplit] = useState(50);
  const [length,setLength] = useState(0);
  const duration = (ms: number) => setLength(previous => Math.max(previous, ms));
  const raw = Number(query.get("t"));
  const time = Number.isFinite(raw) && raw >= 0 ? Math.round(raw) : 0;
  const swipe = query.get("mode") !== "side";
  return (
    <section className="history-compare">
      <div className="history-row">
        <b>Before · {a.sha.slice(0,8)}</b>
        <select aria-label="Comparison mode" value={swipe ? "swipe" : "side"}
          onChange={event => update({mode:event.target.value}, true)}>
          <option value="swipe">Swipe</option><option value="side">Side by side</option>
        </select>
        <b>After · {b.sha.slice(0,8)}</b>
      </div>
      <div className={swipe ? "history-stage swipe" : "history-stage"}>
        <div><Capture row={a} time={time} duration={duration} /></div>
        <div style={swipe ? {clipPath:"inset(0 0 0 " + split + "%)"} : {}}>
          <Capture row={b} time={time} duration={duration} />
        </div>
        {swipe && <i style={{left:split+"%"}} />}
      </div>
      {swipe && <input aria-label="Before and after divider" type="range" value={split} onChange={event => setSplit(event.target.valueAsNumber)} />}
      {(a.video || b.video) && <label>Frame · {time} ms
        <input aria-label="Timestamp in milliseconds" type="range" min="0" max={Math.max(time,length)}
          value={time} onChange={event => update({t:event.target.value},true)} />
      </label>}
    </section>
  );
}

export function HistoryTimeline({map,index,workspace,changed,query,update}: Navigation & {
  workspace: ViewerWorkspace | undefined;
  map: ExploreMap; index: MapIndex; changed: ReadonlyMap<string,unknown> | undefined;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [remote,setRemote] = useState<Revision[]>();
  const [aliases,setAliases] = useState<Record<string,string>>({});
  const screen = query.get("screen"), app = query.get("app");
  const initialScreen = useRef(screen);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    const controller = new AbortController();
    const embeddedRaw = (window as Window & {__EXPO_EXPLORE_HISTORY__?: unknown}).__EXPO_EXPLORE_HISTORY__;
    const embedded = readHistory(embeddedRaw);
    if (embedded.length) {
      setRemote(embedded);
      setAliases(readHistoryAliases(embeddedRaw));
    } else {
      const historyEndpoint = initialScreen.current ? `/api/history?screen=${encodeURIComponent(initialScreen.current)}` : "/api/history";
      fetch(historyEndpoint, {signal: controller.signal})
        .then(response => response.ok ? response.json() : null)
        .then(value => {
          setRemote(readHistory(value));
          setAliases(readHistoryAliases(value));
        })
        .catch(() => { if (!controller.signal.aborted) setRemote([]); });
    }
    return () => { controller.abort(); element.close(); };
  }, []);
  const rows = useMemo(() => {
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
    const product = remote?.find(row => row.run === map.run.id)?.product
      || (isHeyLoLo(map) ? remote?.[0]?.product : undefined)
      || map.run.bundleId || map.run.name;
    for (const {run, screens, index, buildId} of builds) {
      const videos = new Map([...index.artifacts.values()].filter(a => a.kind === "video").map(a => [a.path, a]));
      for (const screen of screens) {
        const canonicalId = resolveCanonicalScreenId(screen.id, aliases);
        const clip = screen.clips?.at(-1);
        local.set(key(run.id, canonicalId), {
          ...(run.platform === "web" && {
            surfaceType: "web", routeOrUrl: screen.route ?? screen.id,
            viewport: run.environment.viewport ? run.environment.viewport.width + "×" + run.environment.viewport.height : "",
          }),
          product, run: run.id, sha: run.build.gitCommit || run.id, date: run.createdAt,
          branch: "", pr: "", id: canonicalId, name: screenLabel(screen, index),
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
  }, [remote,aliases,map,index,workspace,changed]);
  const filtersKey = new URLSearchParams(Object.keys(clearedFilters).map(key => [key, query.get(key) ?? ""])).toString();
  const groups = useMemo(() => groupsFor(rows,new URLSearchParams(filtersKey)), [rows,filtersKey]);
  const summary = useMemo(() => {
    const matches = groups.flat();
    return `${groups.length} screens · ${new Set(matches.map(row => row.run)).size} runs · ${matches.length.toLocaleString()} revisions`;
  }, [groups]);
  // Filters find a screen. Keep its full history available even when searching for a single SHA.
  const selected = useMemo(() => {
    if (!screen) return undefined;
    const targetId = resolveCanonicalScreenId(screen, aliases);
    const product = app
      || rows.find(row => row.id === targetId && row.run === map.run.id)?.product
      || rows.find(row => row.id === targetId)?.product;
    const revisions = rows.filter(row => row.id === targetId && (!product || row.product === product));
    return revisions.length ? revisions : undefined;
  }, [screen,app,aliases,rows,map.run.id]);
  const keys = revisionKeys(selected ?? []);
  const first = keys.indexOf(query.get("runA") ?? "");
  const second = keys.indexOf(query.get("runB") ?? "");
  const a = selected?.[first], b = selected?.[second];
  const preview = a ?? selected?.find(row => row.run === map.run.id) ?? selected?.at(-1);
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
        {new Set(rows.map(row => row.surfaceType ?? "mobile")).size > 1 &&
          <select aria-label="Surface type" value={query.get("surface") ?? ""}
            onChange={event => update({...clearedScreen, surface:event.target.value}, true)}>
            <option value="">All</option><option value="mobile">Mobile</option><option value="web">Web</option>
            {["component", "desktop"].filter(type => rows.some(row => row.surfaceType === type))
              .map(type => <option key={type} value={type}>{type}</option>)}
          </select>}
        <select aria-label="Media type" value={query.get("media") ?? ""}
          onChange={event => update({...clearedScreen,media:event.target.value},true)}>
          <option value="">All</option><option value="motion">Animations Only</option><option value="changed">Changed Only</option>
        </select>
        <button onClick={() => update({...clearedFilters,...clearedScreen})}>Reset</button>
      </div>
      {selected ? <>
        <div className="history-row">
          <button onClick={() => update(clearedScreen)}>All screens</button>
          <b>{selected[0]!.name}</b>
          <span>{selected.length === 1 ? "One revision" : !a ? "Choose a before revision" : !b ? "Choose an after revision" : "Choose another revision to start again"}</span>
        </div>
        <HistoryStrip key={`screen:${selected[0]!.product}:${selected[0]!.id}`} rows={selected} caption={row => row.date.slice(0,10) || row.run}
          badge={i => i === first ? "A" : i === second ? "B" : ""}
          pick={i => update(!a || b || i === first ? {...clearedPair,runA:keys[i]!} : {runB:keys[i]!,mode:"swipe",t:"0"})} />
        {preview && !b && <div className="history-stage"><div>
          <Capture row={preview} time={0} duration={() => {}} />
        </div></div>}
        {a && b && first !== second && <Comparison key={JSON.stringify([first,second])} {...{a,b,query,update}} />}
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
