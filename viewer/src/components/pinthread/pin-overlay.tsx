import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { activeArtifactReport } from "../../utils/artifact-report";
import { normalizedPoint, videoPoint } from "../../../../src/contracts/pin-geometry";
import type { Pin, PinTarget } from "../../../../src/contracts/pinthread";
import "./pins.css";

type Video = {
  duration: number;
  fps: number | undefined;
  split: boolean;
  pause: () => number;
  seek: (time: number) => void;
  timeline: HTMLElement | null;
};
type Props = {
  target: PinTarget | undefined;
  side: "before" | "after";
  divider?: number | undefined;
  video?: Video;
};
type Point = Pick<Pin, "xNorm" | "yNorm" | "timeMs" | "frameIndex">;

export function PinOverlay({ target, ...props }: Props) {
  if (activeArtifactReport || !target || !/^[a-f0-9]{64}$/.test(target.blobSha)) return null;
  const query = new URLSearchParams(target).toString();
  return <Threads key={query} {...props} target={target} query={query} />;
}

function Threads({ target, query, side, divider, video }: Props & { target: PinTarget; query: string }) {
  const [pins, setPins] = useState<Pin[]>([]);
  const [placing, setPlacing] = useState(false);
  const [openOnly, setOpenOnly] = useState(true);
  const [selected, select] = useState<string>();
  const [draft, setDraft] = useState<Point>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const layer = useRef<HTMLDivElement>(null);
  const [mediaBox, setMediaBox] = useState<React.CSSProperties>({});
  const isVideo = !!video;
  const swiping = divider != null;
  useEffect(() => {
    const element = layer.current!;
    const container = element.parentElement!;
    const selector = isVideo ? (side === "before" ? "video:first-of-type" : "video:last-of-type")
      : swiping ? ".visual-swipe-" + side : ".compare-flip-layer[data-side=" + side + "] img, .compare-frame > img";
    function measure() {
      const media = container.querySelector<HTMLImageElement | HTMLVideoElement>(selector);
      if (!media) return;
      const w = media instanceof HTMLVideoElement ? media.videoWidth : media.naturalWidth;
      const h = media instanceof HTMLVideoElement ? media.videoHeight : media.naturalHeight;
      if (!w || !h) return;
      const style = getComputedStyle(media);
      const fit = style.objectFit === "cover" ? Math.max : Math.min;
      const scale = fit(element.clientWidth / w, element.clientHeight / h);
      const width = w * scale, height = h * scale;
      setMediaBox({ width, height, left: (element.clientWidth - width) / 2,
        top: style.objectPosition.endsWith(" 0%") ? 0 : (element.clientHeight - height) / 2 });
    }
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    container.addEventListener("load", measure, true);
    return () => {
      observer.disconnect();
      container.removeEventListener("load", measure, true);
    };
  }, [side, isVideo, swiping]);
  const dialog = useRef<HTMLDialogElement>(null);
  const current = pins.find(p => p.id === selected);
  const shown = pins.filter(p => !openOnly || p.status === "open");
  const visible = !!(draft || current);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/pins?" + query, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw Error();
      const data = await response.json();
      if (!Array.isArray(data)) throw Error();
      if (!controller.signal.aborted) { setPins(data); setLoaded(true); }
    }).catch(() => { if (!controller.signal.aborted) setError("Pins unavailable"); });
    return () => controller.abort();
  }, [query]);
  useEffect(() => {
    if (visible) dialog.current?.showModal();
    else dialog.current?.close();
  }, [visible]);

  function close() {
    select(undefined);
    setDraft(undefined);
    setError("");
  }
  function show(pin: Pin) {
    setPlacing(false);
    if (video && pin.timeMs != null) {
      video.pause();
      video.seek(pin.frameIndex != null && video.fps ? pin.frameIndex / video.fps : pin.timeMs / 1000);
    }
    select(pin.id);
  }
  async function save(change: object) {
    setBusy(true);
    try {
      const response = await fetch("/api/pins", {
        method: current ? "PATCH" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify(current ? { id: current.id, ...change } : { ...target, ...draft, ...change }),
      });
      if (!response.ok) throw Error();
      const saved: Pin = await response.json();
      setPins(list => [...list.filter(p => p.id !== saved.id), saved]);
      close();
    } catch { setError("Could not save. Try again."); }
    finally { setBusy(false); }
  }
  const before = side === "before";
  // Leave the native range thumb and its drag target exposed in Swipe.
  const gap = video && !placing ? 9 : 0;
  const clipPath = divider == null ? undefined : before
    ? `inset(0 calc(${100 - divider}% + ${gap}px) 0 0)` : `inset(0 0 0 calc(${divider}% + ${gap}px))`;
  return <>
    <div className="pin-layer" ref={layer} style={{
      ...(video?.split ? { width: "50%", left: before ? 0 : "50%" } : {}), clipPath,
    }}>
      <div className="pin-tools" style={before ? { left: 5 } : { right: 5 }}>
        <button type="button" disabled={!loaded} aria-pressed={placing} aria-label={"Pin " + side}
          onClick={() => setPlacing(!placing)}>{placing ? "Cancel" : "+ Pin"}</button>
        {pins.length > 0 && <button type="button" onClick={() => setOpenOnly(!openOnly)}>
          {openOnly ? "Open" : "All"} · {shown.length}
        </button>}
        {error && !visible && <span role="alert">{error}</span>}
      </div>
      <div className="pin-media" data-pin-blob={target.blobSha} style={mediaBox}>
      {loaded && (placing || video) && <button type="button" className="pin-place"
        aria-label={"Place pin on " + side} onClick={event => {
          const point = event.detail ? normalizedPoint(event.clientX, event.clientY, event.currentTarget.getBoundingClientRect())
            : { xNorm: 0.5, yNorm: 0.5 };
          if (!point) return;
          setDraft({ ...point, ...(video ? videoPoint(video.pause(), video.fps) : {}) });
          setPlacing(false);
        }} />}
      {shown.map((pin, i) => <button key={pin.id} type="button" className="pin-dot"
        style={{ left: pin.xNorm * 100 + "%", top: pin.yNorm * 100 + "%" }}
        aria-label={"View " + side + " pin " + (i + 1)} onClick={() => show(pin)}>{i + 1}</button>)}
      </div>
    </div>
    {video?.timeline && createPortal(shown.map((pin, i) => pin.timeMs == null ? null :
      <button key={pin.id} className="pin-tick" type="button" onClick={() => show(pin)}
        aria-label={side + " pin at " + pin.timeMs + " ms"}
        style={{ left: pin.timeMs / (video.duration * 10) + "%", top: before ? -6 : "70%" }}>{i + 1}</button>
    ), video.timeline)}
    {createPortal(<dialog className="pin-dialog" ref={dialog} onClose={close}
      onCancel={event => { if (busy) event.preventDefault(); }} onClick={event => event.stopPropagation()}>
      {visible && <form onSubmit={event => {
        event.preventDefault();
        void save(Object.fromEntries(new FormData(event.currentTarget)));
      }}>
        <strong>{current?.category ?? "New pin"} · {side}
          {(draft ?? current)?.timeMs != null && " · " + (draft ?? current)?.timeMs + " ms"}</strong>
        {current?.messages.map(m => <p key={m.id}><b>{m.author.name}</b> {m.body}</p>)}
        {!current && <select name="category" aria-label="Category">
          <option value="fix">Fix</option><option value="change">Change</option>
          <option value="question">Question</option><option value="approve">Approve</option>
        </select>}
        <textarea required name="body" maxLength={4000} aria-label="Comment" />
        {error && <span role="alert">{error}</span>}
        <div>
          <button disabled={busy}>{current ? "Reply" : "Save pin"}</button>
          {current && <button type="button" disabled={busy} onClick={() =>
            void save({ status: current.status === "open" ? "resolved" : "open" })}>
            {current.status === "open" ? "Resolve" : "Reopen"}</button>}
          <button type="button" disabled={busy} onClick={close}>Close</button>
        </div>
      </form>}
    </dialog>, document.body)}
  </>;
}
