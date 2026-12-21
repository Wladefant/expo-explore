import type { PinTarget } from "../../../../src/contracts/pinthread";
export type MotionClip = {
  pin?: PinTarget;
  reducedSha?: string;
  id: string;
  src: string;
  poster?: string;
  reducedMotionSrc?: string;
  fps?: number;
  triggerAction?: string;
};
export type MotionPair = { before: MotionClip; after: MotionClip };

export function frameTime(time: number, direction: number, fps: number, duration: number) {
  const rate = Number.isFinite(fps) && fps > 0 ? fps : 60;
  return Math.min(duration, Math.max(0, (Math.round(time * rate) + direction) / rate));
}

export function needsSync(a: number, b: number) {
  return Math.abs(a - b) >= 0.015;
}

export function pairClips(before: MotionClip[], after: MotionClip[]): MotionPair | undefined {
  for (const clip of after) {
    const match = before.find(candidate => candidate.id === clip.id)
      ?? before.find(candidate => clip.triggerAction && candidate.triggerAction === clip.triggerAction);
    if (match) return { before: match, after: clip };
  }
  return undefined;
}
