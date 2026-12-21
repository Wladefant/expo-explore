import { useEffect, useRef } from "react";
import type { MotionClip } from "./motion";

export function WaveformTrack({ clip, length, duration }: { clip: MotionClip; length: number; duration: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const peaks = clip.peaks ?? [];
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#389ba8";
    const step = canvas.width * length / duration / peaks.length;
    peaks.forEach((value, i) => {
      const height = Math.max(1, value * canvas.height);
      ctx.fillRect(i * step, (canvas.height - height) / 2, Math.max(1, step - 1), height);
    });
  }, [clip, length, duration]);
  return <canvas aria-label="Audio waveform" ref={ref} width={1200} height={64} />;
}

export function MotionTracks({ before, after, duration, waveform, length, jump }: {
  before: MotionClip; after: MotionClip; duration: number;
  waveform: MotionClip; length: number; jump: (seconds: number) => void;
}) {
  const series = [before, after].map(clip => (clip.frameTimeline ?? []).filter(f => f.atMs <= duration * 1000));
  const all = series.flat();
  const worst = all.reduce<typeof all[number] | undefined>((max, f) =>
    f.gapMs > (max?.gapMs ?? 33) ? f : max, undefined);
  const x = (ms: number) => ms / duration;
  const y = (gap: number) => 46 - 44 * gap / Math.max(50, worst?.gapMs ?? 0);
  return <>
    {!!all.length && <>
      <div className="motion-tools">
        <span>Frame gaps · Before (dashed) / After (solid) · Red &gt;33 ms</span>
        {worst && <button type="button" onClick={() => jump(worst.atMs / 1000)}>
          Jump to worst jank · {worst.gapMs.toFixed(1)} ms
        </button>}
      </div>
      <svg viewBox="0 0 1000 48" preserveAspectRatio="none" aria-label="Frame gaps and motion energy">
        {series.map((frames, i) => <g key={i} stroke={i ? "#299c89" : "#5587f5"} fill="none">
          <path opacity=".25" d={frames.map(f => `M${x(f.atMs)} 48v-${f.motionDelta * 48}`).join(" ")} />
          <polyline strokeWidth="2" strokeDasharray={i ? undefined : "5 4"}
            points={frames.map(f => x(f.atMs) + "," + y(f.gapMs)).join(" ")} />
        </g>)}
        <path stroke="#e34444" strokeWidth="2" d={all.filter(f => f.gapMs > 33)
          .map(f => `M${x(f.atMs)} 48V${y(f.gapMs)}`).join(" ")} />
      </svg>
    </>}
    {!!waveform.peaks?.length && <WaveformTrack clip={waveform} length={length} duration={duration} />}
    {[before, after].map((clip, i) => !!clip.markers?.length && <div className="motion-cues" key={i}>
      {clip.markers.filter(m => m.atMs <= duration * 1000).map((m, j) =>
      <button key={i + "-" + j} type="button" className="motion-cue"
        style={{ left: "clamp(50px, " + x(m.atMs) / 10 + "%, 100% - 50px)" }}
        title={m.kind + " · " + m.atMs + " ms"} onClick={() => jump(m.atMs / 1000)}>
        {i ? "A" : "B"} · {m.kind.replaceAll("_", " ")}
      </button>)}
    </div>)}
  </>;
}
