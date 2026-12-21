import { get as httpGet } from "node:http";
import { get as httpsGet } from "node:https";
import { once } from "node:events";
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import sharp from "sharp";

type Frame = { at: number; bytes: Buffer; source: "mjpeg" | "screenshot" };
const soi = Buffer.from([255, 216]),
  eoi = Buffer.from([255, 217]);

// WDA multipart boundaries and JPEG markers can both straddle reads.
export async function* jpegs(stream: AsyncIterable<Uint8Array>) {
  let data: Buffer = Buffer.alloc(0);
  for await (const chunk of stream) {
    data = Buffer.concat([data, chunk]);
    for (;;) {
      const start = data.indexOf(soi);
      if (start < 0) {
        data = data.subarray(-1);
        break;
      }
      const end = data.indexOf(eoi, start + 2);
      if (end < 0) {
        data = data.subarray(start);
        if (data.length > 12_000_000) throw Error("Oversized MJPEG frame");
        break;
      }
      yield Buffer.from(data.subarray(start, end + 2));
      data = data.subarray(end + 2);
    }
  }
}

async function thumbnail(bytes: Buffer) {
  return sharp(bytes).resize(48, 96, { fit: "fill" }).greyscale().raw().toBuffer();
}
function motionDelta(a: Buffer, b: Buffer) {
  let count = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i]! - b[i]!) > 10) count++;
  return count / a.length;
}

export class MjpegRecorder {
  private frames: Frame[] = [];
  private size = 0;
  private running = false;
  private pump?: Promise<void>;
  private abort?: AbortController;
  private failure: unknown;
  constructor(
    private url: string,
    private screenshot: () => Promise<Buffer>,
  ) {}

  private add(bytes: Buffer, source: Frame["source"]) {
    const at = performance.now();
    this.frames.push({ at, bytes, source });
    this.size += bytes.length;
    while (this.frames.length && (this.frames[0]!.at < at - 20000 || this.size > 192 * 1024 * 1024)) {
      this.size -= this.frames.shift()!.bytes.length;
    }
  }
  private async collect() {
    const abort = (this.abort = new AbortController());
    const get = this.url.startsWith("https:") ? httpsGet : httpGet;
    let watchdog = setTimeout(() => abort.abort(), 1500);
    try {
      // Own the socket so stop() also interrupts a stalled multipart read.
      const request = get(this.url, { agent: false });
      request.on("error", () => abort.abort());
      abort.signal.addEventListener("abort", () => request.destroy(), { once: true });
      const [response] = await once(request, "response", { signal: abort.signal });
      if (response.statusCode !== 200) throw Error("Stream unavailable");
      for await (const frame of jpegs(response)) {
        if (!this.running || abort.signal.aborted) break;
        clearTimeout(watchdog);
        watchdog = setTimeout(() => abort.abort(), 1500);
        this.add(frame, "mjpeg");
      }
    } catch {
      /* Missing forward or interrupted MJPEG. */
    } finally {
      clearTimeout(watchdog);
      abort.abort();
    }
    while (this.running) {
      const frame = await this.screenshot();
      if (!this.running) break;
      this.add(frame, "screenshot");
      await sleep(16);
    }
  }
  async start() {
    if (this.running) throw Error("Already recording");
    this.running = true;
    this.failure = undefined;
    this.pump = this.collect().catch((e) => {
      this.failure = e;
    });
    await this.ready();
  }
  async stop() {
    this.running = false;
    this.abort?.abort();
    await this.pump;
    this.frames = [];
    this.size = 0;
  }
  private latest() {
    if (this.failure) throw this.failure;
    if (!this.running) throw Error("Recorder stopped");
    return this.frames.at(-1);
  }
  async ready() {
    const deadline = performance.now() + 5000;
    while (performance.now() < deadline) {
      const last = this.latest();
      if (last && last.at - this.frames[0]!.at >= 400 && performance.now() - last.at < 250) return;
      await sleep(20);
    }
    throw Error("No fresh frames for pre-roll");
  }
  async settle(timeoutMs = 6000) {
    const start = performance.now();
    let at = start,
      stable = start,
      previous: Buffer | undefined,
      samples = 0;
    while (performance.now() - start < timeoutMs) {
      const frame = this.latest();
      if (!frame || frame.at - at < 50) {
        await sleep(12);
        continue;
      }
      const next = await thumbnail(frame.bytes);
      at = frame.at;
      if (!previous || motionDelta(previous, next) > 0.005) {
        stable = at;
        samples = 0;
      }
      previous = next;
      if (++samples >= 4 && at - stable >= 250 && at - start >= 400) return;
    }
    throw Error("Animation did not settle");
  }
  async slice(start: number) {
    const end = performance.now() + 300;
    while ((this.latest()?.at ?? 0) < end) {
      if (performance.now() > end + 2000) throw Error("Missing post-roll");
      await sleep(12);
    }
    let index = this.frames.length - 1;
    while (index >= 0 && this.frames[index]!.at > start - 400) index--;
    if (index < 0) throw Error("Pre-roll evicted");
    return { start: start - 400, end, settleMs: end - 300 - start, frames: this.frames.slice(index + 1).filter((f) => f.at <= end) };
  }
}

// Use capture timestamps, including slow screenshot bursts. Never label duplicates as 60 fps.
export async function encodeClip(
  { frames, start, end, settleMs }: { frames: Frame[]; start: number; end: number; settleMs?: number },
  dir: string,
  codec = "libx264",
) {
  await mkdir(dir, { recursive: true });
  const last = frames.at(-1)!;
  const durationMs = end - start;
  if (frames.length < 2 || !(durationMs > 0)) throw Error("Empty transition");
  const frameTimeline = [];
  let previous: Buffer | undefined;
  const list = ["ffconcat version 1.0"];
  for (const [i, frame] of frames.entries()) {
    const sample = await thumbnail(frame.bytes);
    frameTimeline.push({
      atMs: frame.at - start,
      gapMs: i ? frame.at - frames[i - 1]!.at : 0,
      motionDelta: previous ? motionDelta(previous, sample) : 0,
    });
    previous = sample;
    const name = i + ".jpg";
    const bytes =
      frame.source === "mjpeg" ? frame.bytes : await sharp(frame.bytes).jpeg({ quality: 92 }).toBuffer();
    await writeFile(join(dir, name), bytes);
    list.push("file " + name, "option framerate 1000");
    list.push("duration " + (((frames[i + 1]?.at ?? end) - (i ? frame.at : start)) / 1000).toFixed(6));
  }
  await writeFile(join(dir, "frames.txt"), list.join("\n") + "\n");
  await promisify(execFile)(
    "ffmpeg",
    [
      "-nostdin",
      "-v",
      "error",
      "-xerror",
      "-f",
      "concat",
      "-safe",
      "0",
      "-protocol_whitelist",
      "file",
      "-i",
      "frames.txt",
      "-an",
      "-vf",
      "pad=ceil(iw/2)*2:ceil(ih/2)*2",
      "-fps_mode",
      "vfr",
      "-pix_fmt",
      "yuv420p",
      "-c:v",
      codec,
      "-movflags",
      "+faststart",
      "clip.mp4",
    ],
    { cwd: dir, timeout: 90000 },
  );
  const { stdout } = await promisify(execFile)(
    "ffprobe",
    [
      "-v",
      "error",
      "-count_frames",
      "-select_streams",
      "v:0",
      "-show_entries",
      "stream=nb_read_frames",
      "-of",
      "csv=p=0",
      "clip.mp4",
    ],
    { cwd: dir, timeout: 90000 },
  );
  const decodedFrames = Number(stdout.trim());
  if (!Number.isSafeInteger(decodedFrames) || decodedFrames < 2) throw Error("Invalid encoded frame count");
  await sharp(last.bytes).webp().toFile(join(dir, "poster.webp"));
  const gaps = frameTimeline.slice(1).map(frame => frame.gapMs).sort((a, b) => a - b);
  const elapsed = last.at - frames[0]!.at;
  return {
    frameTimeline,
    ...(elapsed > 0 && { observedFps: gaps.length * 1000 / elapsed }),
    p95FrameGapMs: gaps[Math.ceil(gaps.length * 0.95) - 1]!,
    maxFrameGapMs: gaps.at(-1)!,
    jankFrameCount: gaps.filter(gap => gap > 33).length,
    ...(settleMs !== undefined && { settleMs }),
    fps: (decodedFrames * 1000) / durationMs,
    durationMs,
    label: frames.some((f) => f.source === "screenshot") ? "Screenshot fallback" : "WDA MJPEG",
  };
}
