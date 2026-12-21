/** Times are milliseconds from clip start, except settleMs (from the action). */
export type MotionMetadata = {
  observedFps?: number;
  p95FrameGapMs?: number;
  maxFrameGapMs?: number;
  jankFrameCount?: number;
  settleMs?: number;
  frameTimeline?: { atMs: number; gapMs: number; motionDelta: number }[];
  peaks?: number[];
  markers?: { atMs: number; kind: "tap" | "tts_first_audio" | "sfx" }[];
  previewArtifactId?: string;
  stripArtifactId?: string;
};
