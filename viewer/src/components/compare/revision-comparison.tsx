import { useEffect, useRef, useState } from "react";
import { clearedPair, revisionKeys, type Revision, type useHistoryQuery } from "../../hooks/history";
import { ScreenshotImage } from "../shared/screenshot-image";
import { HistoryStrip } from "../views/screens-filmstrip";

type Navigation = ReturnType<typeof useHistoryQuery>;

function Capture({row, time, duration}: {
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

export function RevisionComparison({selected,current,query,update,compare = false}: Navigation & {
  selected: Revision[]; current: string; compare?: boolean;
}) {
  const keys = revisionKeys(selected);
  const position = (key: string, fallback: number) => query.has(key) ? keys.indexOf(query.get(key)!) : fallback;
  const second = position("runB", compare && !query.has("runA") ? selected.length - 1 : -1);
  const first = position("runA", compare ? second - 1 : -1);
  const a = selected[first], b = selected[second];
  const preview = a ?? b ?? selected.find(row => row.run === current) ?? selected.at(-1);
  const picker = (label: string, key: string, index: number) => (
    <label>{label} <select aria-label={label + " revision"} value={keys[index] ?? ""}
      onChange={event => update({[key]:event.target.value, t:"", ...(compare ? {
        [key === "runA" ? "runB" : "runA"]:keys[key === "runA" ? second : first] ?? "",
      } : {})})}>
      <option value="" disabled>Choose revision</option>
      {selected.map((row,i) => <option key={keys[i]} value={keys[i]}>{row.date.slice(0,10)} · {row.run} · {i+1}</option>)}
    </select></label>
  );
  return <>
    <div className="history-row">
      <b>{selected[0]!.name}</b>
      <span>{selected.length === 1 ? "One revision" : selected.length + " revisions"}</span>
      {picker("Before","runA",first)}
      {picker("After","runB",second)}
    </div>
    <HistoryStrip key={selected[0]!.id} rows={selected} caption={row => row.date.slice(0,10) || row.run}
      badge={i => i === first ? "A" : i === second ? "B" : ""}
      pick={i => update(!a || b || i === first ? {...clearedPair,runA:keys[i]!} : {runB:keys[i]!,mode:"swipe",t:"0"})} />
    {preview && (!a || !b || first === second) && <div className="history-stage"><div>
      <Capture row={preview} time={0} duration={() => {}} />
    </div></div>}
    {a && b && first !== second && <Comparison key={JSON.stringify([first,second])} {...{a,b,query,update}} />}
  </>;
}
