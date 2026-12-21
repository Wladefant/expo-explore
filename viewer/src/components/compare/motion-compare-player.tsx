import { useCallback, useEffect, useRef, useState } from "react";
import { PinOverlay } from "../pinthread/pin-overlay";
import { modalOpen } from "../../utils/shortcuts";
import { frameTime, needsSync, type MotionPair } from "./motion";
import "./motion-compare.css";

export function MotionComparePlayer({ pair, onFallback }: { pair: MotionPair; onFallback: () => void }) {
  const [reduced, setReduced] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [mode, setMode] = useState("Swipe");
  const [amount, setAmount] = useState(50);
  const [difference, setDifference] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const change = () => setReduced(media.matches);
    media.addEventListener("change", change);
    const observer = new IntersectionObserver(([entry]) => setVisible(!!entry?.isIntersecting));
    observer.observe(root.current!);
    return () => {
      observer.disconnect();
      media.removeEventListener("change", change);
    };
  }, []);
  const { before, after } = pair;
  const left = reduced && before.reducedMotionSrc || before.src;
  const right = reduced && after.reducedMotionSrc || after.src;
  return <div ref={root} className="motion-compare">
    <div className="motion-tools">
      {["Swipe", "Side-by-side", "Onion skin"].map(name =>
        <button key={name} type="button" aria-pressed={mode === name} onClick={() => setMode(name)}>{name}</button>)}
      <button type="button" aria-pressed={reduced} onClick={() => setReduced(!reduced)}>Reduce motion</button>
    </div>
    <Transport key={JSON.stringify([left, right, reduced])} pair={pair} visible={visible}
      autoplay={!reduced || !!(before.reducedMotionSrc && after.reducedMotionSrc)}
      left={left} right={right} mode={mode} amount={amount} setAmount={setAmount}
      difference={difference} setDifference={setDifference} onFallback={onFallback} />
  </div>;
}

function Transport(props: {
  pair: MotionPair; visible: boolean; autoplay: boolean; left: string; right: string;
  mode: string; amount: number; setAmount: (n: number) => void;
  difference: boolean; setDifference: (v: boolean) => void; onFallback: () => void;
}) {
  const { pair, visible, left, right, mode, amount, difference } = props;
  const before = useRef<HTMLVideoElement>(null);
  const after = useRef<HTMLVideoElement>(null);
  const [track, setTrack] = useState<HTMLDivElement | null>(null);
  const timeline = useRef<HTMLInputElement>(null);
  const clock = useRef<HTMLOutputElement>(null);
  const position = useRef(0);
  const presented = useRef<Partial<Record<"before" | "after", number>>>({});
  useEffect(() => {
    const cleanups = (["before", "after"] as const).map(side => {
      const media = (side === "before" ? before : after).current!;
      if (!media.requestVideoFrameCallback) return;
      let handle: number;
      const observe = () => {
        handle = media.requestVideoFrameCallback((_, frame) => {
          presented.current[side] = frame.mediaTime;
          observe();
        });
      };
      const clear = () => { delete presented.current[side]; };
      media.addEventListener("seeking", clear);
      observe();
      return () => {
        media.removeEventListener("seeking", clear);
        media.cancelVideoFrameCallback(handle);
      };
    });
    return () => cleanups.forEach(cleanup => cleanup?.());
  }, []);
  const [playing, setPlaying] = useState(props.autoplay);
  const [ready, setReady] = useState(false);
  const [duration, setDuration] = useState(0);
  const [aspect, setAspect] = useState(390 / 844);
  const [rate, setRate] = useState(1);
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState<number>();
  const stop = end ?? duration;
  const fps = pair.after.fps ?? pair.before.fps ?? 60;

  const display = useCallback((time: number) => {
    position.current = time;
    timeline.current!.value = String(time);
    clock.current!.value = time.toFixed(3) + "s";
  }, []);
  const seek = useCallback((time: number) => {
    before.current!.currentTime = after.current!.currentTime = time;
    display(time);
  }, [display]);
  function metadata() {
    const a = before.current!, b = after.current!;
    const length = Math.min(a.duration, b.duration);
    if (!Number.isFinite(length) || length <= 0) return;
    if (b.videoHeight) setAspect(b.videoWidth / b.videoHeight);
    setDuration(length);
    setReady(true);
    seek(Math.min(position.current, length));
  }
  const step = useCallback((direction: number) => {
    setPlaying(false);
    seek(frameTime(position.current, direction, fps, duration));
  }, [duration, fps, seek]);

  const wasVisible = useRef(false);
  useEffect(() => {
    if (visible) {
      wasVisible.current = true;
      return;
    }
    if (wasVisible.current) {
      // Removing src alone can retain a decoded frame and the previous resource.
      before.current?.load();
      after.current?.load();
    }
  }, [visible]);

  useEffect(() => {
    if (!visible || !ready || !duration) return;
    function key(event: KeyboardEvent) {
      if (modalOpen() || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (!(event.target instanceof Element)) return;
      const target = event.target;
      if (target.closest("select, textarea, [contenteditable], [role=dialog], input:not([type=range])")) return;
      if (target.matches("input") && target !== timeline.current && event.key.startsWith("Arrow")) return;
      const direction = ["ArrowLeft", "["].includes(event.key) ? -1 : ["ArrowRight", "]"].includes(event.key) ? 1 : 0;
      if (!direction) return;
      event.preventDefault();
      step(direction);
    }
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [visible, ready, duration, step]);

  useEffect(() => {
    const a = before.current!, b = after.current!;
    if (!visible || !ready || !playing || !duration) return;
    let active = true;
    let vfcHandle: number | undefined;
    let rafHandle: number | undefined;
    const native = typeof a.requestVideoFrameCallback === "function";
    function syncFrame() {
      if (!active) return;
      if (a.seeking || b.seeking) return;
      if (a.currentTime >= stop || b.ended || a.ended) restart();
      else {
        // Sample both playback clocks together. Frame metadata describes a previous presentation.
        if (needsSync(a.currentTime, b.currentTime)) b.currentTime = a.currentTime;
        display(a.currentTime);
      }
    }
    function scheduleVfc() {
      if (!native || !active) return;
      vfcHandle = a.requestVideoFrameCallback(() => {
        syncFrame();
        scheduleVfc();
      });
    }
    function scheduleRaf() {
      if (!active) return;
      rafHandle = requestAnimationFrame(() => {
        syncFrame();
        scheduleRaf();
      });
    }
    function play() {
      a.playbackRate = b.playbackRate = rate;
      Promise.all([a.play(), b.play()]).catch(() => { if (active) setPlaying(false); });
    }
    function restart() {
      if (a.seeking || b.seeking) return;
      seek(start);
      play();
    }
    if (position.current < start || position.current >= stop) seek(start);
    play();
    scheduleVfc();
    scheduleRaf();
    a.addEventListener("ended", restart);
    b.addEventListener("ended", restart);
    return () => {
      active = false;
      a.removeEventListener("ended", restart);
      b.removeEventListener("ended", restart);
      if (native && vfcHandle !== undefined) a.cancelVideoFrameCallback(vfcHandle);
      if (rafHandle !== undefined) cancelAnimationFrame(rafHandle);
      a.pause();
      b.pause();
    };
  }, [duration, ready, playing, visible, rate, start, stop, display, seek]);

  const split = mode === "Side-by-side";
  const swipe = mode === "Swipe";
  const overlays = (["before", "after"] as const).map(side => {
    const clip = pair[side];
    const isBefore = side === "before";
    const source = isBefore ? left : right;
    const target = clip.pin && source !== clip.src
      ? { ...clip.pin, blobSha: clip.reducedSha ?? "" } : clip.pin;
    if (!ready || !target || (!split && !swipe && isBefore)) return null;
    return <PinOverlay key={side} side={side} target={target} divider={swipe ? amount : undefined}
      video={{ duration, split, fps: clip.fps, timeline: track, seek,
        pause() {
          before.current!.pause();
          after.current!.pause();
          setPlaying(false);
          const media = (isBefore ? before : after).current!;
          return playing && !media.seeking ? presented.current[side] ?? media.currentTime : media.currentTime;
        },
      }} />;
  });
  const common = { muted: true, playsInline: true, preload: "metadata", onLoadedMetadata: metadata, onEmptied: () => setReady(false), onError: props.onFallback };
  return <>
    <div className="motion-stage">
      <div className="motion-frames" style={{ aspectRatio: aspect * (split ? 2 : 1) }}>
        <video {...common} ref={before} aria-label="Before" poster={pair.before.poster} src={visible ? left : undefined} />
        <video {...common} ref={after} aria-label="After" poster={pair.after.poster} src={visible ? right : undefined}
          style={split ? {} : { position: "absolute", inset: 0, width: "100%",
            clipPath: swipe ? "inset(0 0 0 " + amount + "%)" : undefined,
            mixBlendMode: !swipe && difference ? "difference" : "normal",
            opacity: swipe || difference ? 1 : amount / 100 }} />
        {swipe && <input className="motion-divider" type="range" aria-label="Swipe divider" value={amount}
          onChange={event => props.setAmount(event.target.valueAsNumber)} />}
        {overlays}
      </div>
    </div>
    {mode === "Onion skin" && <div className="motion-tools">
      Opacity <input type="range" aria-label="After opacity" disabled={difference} value={amount}
        onChange={event => props.setAmount(event.target.valueAsNumber)} />
      <button type="button" aria-pressed={difference} onClick={() => props.setDifference(!difference)}>Difference</button>
    </div>}
    <div className="motion-tools">
      <span>Before / After</span>
      <div className="pin-timeline" ref={setTrack}>
      <input ref={timeline} type="range" aria-label="Timeline" min={0} step="any" max={duration} defaultValue={0}
        disabled={!ready} onChange={event => { setPlaying(false); seek(event.target.valueAsNumber); }} />
      </div>
      <output ref={clock}>0.000s</output>
    </div>
    <div className="motion-tools">
      <button type="button" disabled={!ready} onClick={() => step(-1)} aria-label="Previous frame">−1</button>
      <button type="button" disabled={!ready} onClick={() => setPlaying(!playing)}>{playing ? "Pause" : "Play"}</button>
      <button type="button" disabled={!ready} onClick={() => step(1)} aria-label="Next frame">+1</button>
      <select aria-label="Speed" value={rate} onChange={event => setRate(Number(event.target.value))}>
        {[0.1, 0.25, 0.5, 1, 2].map(speed => <option key={speed} value={speed}>{speed}×</option>)}
      </select>
      <button type="button" disabled={!ready} onClick={() => { if (position.current < stop) setStart(position.current); }}>A {start.toFixed(2)}</button>
      <button type="button" disabled={!ready} onClick={() => { if (position.current > start) setEnd(position.current); }}>B {stop.toFixed(2)}</button>
      <button type="button" onClick={() => { setStart(0); setEnd(undefined); }}>Reset loop</button>
    </div>
  </>;
}
