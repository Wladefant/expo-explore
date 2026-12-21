import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import sharp from "sharp";
import { z } from "zod";
import { CONTRACT, type ExploreMap, type HistoryIndex } from "../types.js";
import { ExploreStore, recordObservation, slug, validateMap } from "../map/store.js";
import { encodeClip } from "./mjpeg-recorder.js";
import { WdaClient } from "./wda-client.js";

const text = z.string().min(1);
const target = z.union([
  text,
  z.object({ predicate: text }),
  z.object({ chain: text }),
  z.object({ labelContains: text }),
]);
const destination = { to: text, expect: target };
export const preset = z.object({
  bundleId: text,
  syntheticPin: z
    .string()
    .regex(/^\d{4}$/)
    .optional(),
  flows: z.record(
    text,
    z.object({
      start: text,
      ready: target,
      steps: z
        .array(
          z.union([
            z.strictObject({ tap: target, ...destination }),
            z.strictObject({ enterSyntheticPin: target, ...destination }),
            z.strictObject({ swipe: z.enum(["left", "right", "up", "down"]), ...destination }),
          ]),
        )
        .min(1),
    }),
  ),
});
type RunOptions = {
  app: z.input<typeof preset>;
  flow: string;
  commit: string;
  id: string;
  output: string;
  root?: string | undefined;
  wda?: string;
  mjpeg?: string;
  codec?: string;
};
const now = () => new Date().toISOString();

export async function publish(output: string, root: string) {
  const store = new ExploreStore(output);
  const map = await store.read();
  const errors = await validateMap(map, store);
  if (errors.length) throw Error(errors.join("\n"));
  const script = fileURLToPath(new URL("../../atlas-service/ingest-run.mjs", import.meta.url));
  await promisify(execFile)(process.execPath, [
    script,
    "--phone",
    "--root",
    root,
    "--input",
    output,
    "--id",
    map.run.id,
    "--timestamp",
    map.run.createdAt,
    "--commit",
    map.run.build.gitCommit!,
  ]);
}

export async function captureFlow(options: RunOptions) {
  const { id, commit, output, root } = options;
  const app = preset.parse(options.app);
  const flow = app.flows[options.flow];
  if (!flow || !Object.hasOwn(app.flows, options.flow)) throw Error("Unknown flow");
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}$/.test(id) || id === "current" || !/^[a-f0-9]{7,64}$/.test(commit))
    throw Error("Expected safe run ID and app commit");
  const titles = new Set([flow.start, ...flow.steps.map((step) => step.to)]);
  if (new Set(Array.from(titles, slug)).size !== titles.size) throw Error("Screen IDs collide");
  if (!app.syntheticPin && flow.steps.some((step) => "enterSyntheticPin" in step))
    throw Error("Missing synthetic fixture");
  const createdAt = now();
  const store = new ExploreStore(output);
  const map: ExploreMap = {
    contract: CONTRACT,
    revision: 0,
    run: {
      id,
      name: options.flow,
      platform: "ios",
      controller: "wda",
      bundleId: app.bundleId,
      status: "draft",
      createdAt,
      updatedAt: createdAt,
      build: { gitCommit: commit },
      environment: {},
      exploration: "black-box",
      limits: { maxScreens: flow.steps.length + 1, maxActions: flow.steps.length, maxDurationMinutes: 60 },
    },
    artifacts: [],
    screens: [],
    observations: [],
    variants: [],
    elements: [],
    actionAttempts: [],
    transitions: [],
    frontier: [],
    journeys: [],
    gaps: [],
  };
  await mkdir(output, { recursive: true });
  await store.initialize(map, false);
  const phone = new WdaClient({
    bundleId: app.bundleId,
    ...(options.wda && { wda: options.wda }),
    ...(options.mjpeg && { mjpeg: options.mjpeg }),
  });
  const temp = await mkdtemp(join(tmpdir(), "phone-atlas-"));
  try {
    await phone.start();
    await phone.waitFor(flow.ready);
    let source: Awaited<ReturnType<typeof recordObservation>> | undefined;
    for (const [index, step] of flow.steps.entries()) {
      const dir = join(temp, String(index));
      const startedAt = now();
      const clip =
        "tap" in step
          ? await phone.navigate(step.tap, step.expect)
          : "swipe" in step
            ? await phone.swipe(step.swipe, step.expect)
            : await phone.type(step.enterSyntheticPin, app.syntheticPin!, step.expect);
      const completedAt = now();
      const metadata = await encodeClip(clip, dir, options.codec);
      const pending = [];
      if (!source) {
        const screenshotPath = join(temp, "entry.webp");
        await sharp(clip.frames[0]!.bytes).webp().toFile(screenshotPath);
        source = await recordObservation({
          map,
          store,
          title: flow.start,
          screenId: slug(flow.start),
          start: true,
          screenshotPath,
          elements: [],
          capturedAt: startedAt,
        });
        pending.push(...source.preparedArtifacts);
      }
      const result = await recordObservation({
        map,
        store,
        title: step.to,
        screenId: slug(step.to),
        screenshotPath: join(dir, "poster.webp"),
        elements: [],
        depth: index + 1,
        capturedAt: completedAt,
      });
      const video = (await store.prepareArtifact(join(dir, "clip.mp4"), "video", result.observation.id))!;
      pending.push(...result.preparedArtifacts, video);
      map.artifacts.push(video.artifact);
      const selector = JSON.stringify(
        "tap" in step ? step.tap : "swipe" in step ? step.swipe : step.enterSyntheticPin,
      );
      const action = {
        label: step.to,
        selector,
        ...("tap" in step
          ? { kind: "press" as const }
          : "swipe" in step
            ? { kind: "swipe" as const, gesture: { direction: step.swipe } }
            : { kind: "fill" as const, input: { fixture: "syntheticPin", redacted: true } }),
      };
      const triggerAction = action.kind + " " + selector;
      const motion = {
        id: "clip-" + index,
        ...metadata,
        ...("tap" in step && { markers: [{ kind: "tap" as const, atMs: 400 }] }),
        triggerAction,
        mimeType: "video/mp4" as const,
        src: video.artifact.path,
        poster: result.preparedArtifacts[0]!.artifact.path,
      };
      (result.screen.clips ??= []).push(motion);
      const attempt = "attempt-" + index;
      map.actionAttempts.push({
        id: attempt,
        sourceScreenId: source.screen.id,
        sourceObservationId: source.observation.id,
        targetScreenId: result.screen.id,
        targetObservationId: result.observation.id,
        action,
        risk: "unknown",
        outcome: source.screen === result.screen ? "same-screen" : "transition",
        startedAt,
        completedAt,
      });
      map.transitions.push({
        id: "edge-" + index,
        fromScreenId: source.screen.id,
        toScreenId: result.screen.id,
        actionKind: action.kind,
        selector,
        firstObservedAt: completedAt,
        lastObservedAt: completedAt,
        attemptIds: [attempt],
      });
      await store.write(map, pending);
      source = result;
    }
  } finally {
    await phone.close();
    await rm(temp, { recursive: true, force: true });
  }
  map.journeys.push({
    id: "phone-flow",
    title: options.flow,
    screenIds: [map.transitions[0]!.fromScreenId, ...map.transitions.map((t) => t.toScreenId)],
    transitionIds: map.transitions.map((t) => t.id),
    attemptIds: map.actionAttempts.map((a) => a.id),
  });
  map.run.status = "complete";
  map.run.completedAt = now();
  await store.write(map);
  const history: HistoryIndex = {
    runs: [
      {
        runId: id,
        commitSha: commit,
        timestamp: createdAt,
        product: app.bundleId,
        catalogPath: "screen-map.json",
      },
    ],
    screenRevisions: Object.fromEntries(map.screens.map((s) => [s.id, [id]])),
  };
  await writeFile(join(output, "history.json"), JSON.stringify(history), { flag: "wx" });
  if (root) await publish(output, root);
  return map;
}
