import { canonicalCapture } from "./screen-resolver.mjs";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import {
  check,
  digest,
  publish,
  read,
  records,
  run,
  stat,
  valid,
  write,
} from "./store.mjs";

const str = { type: "string" };
function* walk(dir, prefix = "") {
  for (const name of fs.readdirSync(dir).sort()) {
    const file = path.join(dir, name),
      s = stat(file);
    if (s.isDirectory()) yield* walk(file, prefix + name + "/");
    else {
      check(s.isFile(), "unsafe input " + file);
      yield prefix + name;
    }
  }
}
function convert(input, out, clip) {
  const settings = clip
    ? [
        "-vf",
        "pad=ceil(iw/2)*2:ceil(ih/2)*2",
        "-pix_fmt",
        "yuv420p",
        "-c:v",
        "libx264",
        "-crf",
        "21",
        "-movflags",
        "+faststart",
      ]
    : ["-frames:v", "1", "-c:v", "libwebp", "-lossless", "1"];
  execFileSync("ffmpeg", [
    "-nostdin",
    "-v",
    "error",
    "-xerror",
    "-protocol_whitelist",
    "file",
    "-i",
    input,
    "-map",
    "0:v:0",
    ...(clip ? ["-map", "0:a:0?", "-c:a", "aac", "-b:a", "96k"] : ["-an"]),
    "-map_metadata",
    "-1",
    ...settings,
    out,
  ]);
  check(stat(out)?.size, "empty media");
}

function analyze(file) {
  const input = ["-v", "error", "-protocol_whitelist", "file", "-i", file];
  const info = JSON.parse(execFileSync("ffprobe", [
    ...input, "-show_entries", "stream=codec_type,duration:format=duration", "-of", "json",
  ]));
  const duration = Number(info.streams.find(s => s.codec_type === "video")?.duration ?? info.format.duration);
  check(duration > 0 && Number.isFinite(duration), "invalid video duration");
  if (!info.streams.some(s => s.codec_type === "audio")) return { duration };
  // Pad delayed audio to its real presentation time. Bin across the video,
  // including trailing silence, so a short sound never stretches to fill it.
  const pcm = execFileSync("ffmpeg", ["-nostdin", ...input, "-map", "0:a:0",
    "-af", "aresample=8000:async=1:first_pts=0", "-ac", "1", "-t", String(duration),
    "-f", "s16le", "pipe:1"], { maxBuffer: 64 * 1024 * 1024 });
  const samples = Math.ceil(duration * 8000);
  const bins = Math.min(1024, Math.ceil(duration * 50));
  const rms = Array.from({ length: bins }, (_, i) => {
    const start = Math.floor(samples * i / bins);
    const end = Math.floor(samples * (i + 1) / bins);
    let sum = 0;
    for (let j = start; j < end && j * 2 < pcm.length; j++) sum += pcm.readInt16LE(j * 2) ** 2;
    return Math.sqrt(sum / (end - start));
  });
  const peak = Math.max(1, ...rms);
  return { duration, peaks: rms.map(x => Math.round(x / peak * 1000) / 1000) };
}

function readMarkers(file) {
  const markers = read(file);
  check(Array.isArray(markers) && markers.every(m =>
    ["tap", "tts_first_audio", "sfx"].includes(m?.kind) && Number.isFinite(m.atMs) && m.atMs >= 0),
    "invalid clip markers");
  return markers.map(({ kind, atMs }) => ({ kind, atMs }));
}

await run(
  {
    "preserve-audio": { type: "boolean" }, // Automatic for every input with audio.
    phone: { type: "boolean" },
    input: str,
    id: str,
    timestamp: str,
    commit: str,
    branch: str,
    pr: str,
    "pull-request": str,
    "pr-title": str,
    "base-branch": str,
    "head-branch": str,
    "head-sha": str,
    repository: str,
    media: str,
  },
  async (store, v) => {
    const { runs, blobs, root } = store;
    const input = fs.realpathSync(v.input);
    const media = fs.realpathSync(v.media ?? input);
    for (const dir of [input, media])
      check(
        !fs.realpathSync(root).startsWith(dir + path.sep) &&
          !dir.startsWith(fs.realpathSync(root) + path.sep) &&
          dir !== fs.realpathSync(root),
        "overlap",
      );
    const native = fs.existsSync(path.join(input, "export-manifest.json"));
    const files = [...walk(input)];
    const manifest = native
      ? read(path.join(input, "export-manifest.json"))
      : null;
    if (native) {
      const latest = read(path.join(input, "agent/latest.json"));
      check(
        latest.commit_sha === manifest.source_sha &&
          latest.provenance_verified === true &&
          latest.provenance_status === "verified_git_tree",
        "unverified evidence source",
      );
      check(
        manifest.contract === "heylolo-evidence.native-export.v1" &&
          manifest.native_workspace_valid === true &&
          manifest.files?.["explore/catalog.json"] &&
          manifest.files["agent/latest.json"] &&
          Object.keys(manifest.files).length === files.length - 1,
        "invalid native export",
      );
      check(!v.commit || v.commit === manifest.source_sha, "commit mismatch");
    }
    const { id } = v;
    const metadata = v["pull-request"] ? read(v["pull-request"]) : {};
    const number = metadata.number ?? v.pr;
    const pr = number ? Number(number) : null;
    check(!number || (/^[1-9]\d*$/.test(number) && Number.isSafeInteger(pr)), "invalid PR");
    check(!v["pull-request"] || (pr && metadata.head?.sha && metadata.base?.ref && metadata.head.ref), "incomplete PR metadata");
    check(!v.pr || Number(v.pr) === pr, "PR mismatch");
    const branch = metadata.head?.ref ?? v["head-branch"] ?? v.branch ?? null;
    const headSha = metadata.head?.sha ?? v["head-sha"];
    const repository = metadata.repository ?? metadata.base?.repo?.full_name ?? v.repository ?? "Wladefant/heylolo-app";
    check(/^[\w.-]+\/[\w.-]+$/.test(repository), "invalid repository");
    const prTitle = metadata.title ?? v["pr-title"] ?? "";
    const baseBranch = metadata.base?.ref ?? v["base-branch"] ?? null;
    for (const field of [branch, baseBranch, prTitle])
      check(field === null || typeof field === "string", "invalid PR label");
    check(
      id && valid(id) && !stat(path.join(runs, id)),
      "invalid or duplicate id",
    );
    const timestamp = new Date(v.timestamp).toISOString();
    const commit = manifest?.source_sha ?? v.commit ?? headSha;
    check(!headSha || headSha === commit, "head SHA mismatch");
    check(/^[a-f0-9]{7,64}$/.test(commit ?? ""), "invalid commit");
    const stage = fs.mkdtempSync(path.join(runs, ".ingest-"));
    async function save(source, relative, ext, expected) {
      const tmp = path.join(stage, ".copy");
      fs.copyFileSync(source, tmp, fs.constants.COPYFILE_EXCL);
      const hash = await digest(tmp);
      if (expected)
        check(
          hash === expected.sha256 && stat(tmp).size === expected.bytes,
          "inventory mismatch " + relative,
        );
      const key = hash + ext;
      const blob = path.join(blobs, key);
      if (!stat(blob)) fs.renameSync(tmp, blob);
      else {
        check(
          stat(blob).isFile() && (await digest(blob)) === hash,
          "bad existing blob",
        );
        fs.unlinkSync(tmp);
      }
      const dest = path.join(stage, relative);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.chmodSync(blob, 0o644);
      fs.linkSync(blob, dest);
      return "/blobs/sha256/" + key;
    }
    async function derivatives(file, index, map, clip) {
      const { duration, peaks } = analyze(file);
      const result = peaks ? { peaks } : {};
      if (clip && peaks) clip.peaks = peaks;
      for (const kind of ["preview", "strip"]) {
        const out = path.join(stage, "." + kind + ".webp");
        const preview = kind === "preview";
        const filter = preview
          ? "scale=160:-2,tpad=stop_mode=clone:stop_duration=0.2,fps=8"
          : `scale=80:-2,tpad=stop_mode=clone:stop_duration=1,fps=8/${duration},tile=8x1`;
        execFileSync("ffmpeg", ["-nostdin", "-v", "error", "-protocol_whitelist", "file",
          "-i", file, "-map", "0:v:0", "-an", "-vf", filter,
          ...(preview ? ["-t", "4", "-loop", "0", "-c:v", "libwebp_anim"] : ["-frames:v", "1", "-c:v", "libwebp"]),
          "-quality", "60", out]);
        check(stat(out)?.size, "empty " + kind);
        const relative = (map ? "artifacts/previews/" : "media/") + index + "." + kind + ".webp";
        result[kind] = await save(out, relative, ".webp");
        if (map) {
          const id = "artifact-" + kind + "-" + index;
          map.artifacts.push({ id, path: relative, kind: "screenshot", mimeType: "image/webp",
            sha256: await digest(out), bytes: stat(out).size, createdAt: map.run.createdAt });
          clip[kind + "ArtifactId"] = id;
        }
        fs.unlinkSync(out);
      }
      return result;
    }
    try {
      if (native)
        for (const file of files) {
          if (file === "export-manifest.json") continue;
          check(
            manifest.files[file] && /^(agent|explore)\//.test(file),
            "unexpected export file " + file,
          );
          await save(
            path.join(input, file),
            file,
            ".bin",
            manifest.files[file],
          );
        }
      let product;
      const screens = [];
      if (v.phone) {
        check(!native && !v.media, "expected standalone phone map");
        const { ExploreStore, validateMap } = await import("../dist/map/store.js");
        const source = new ExploreStore(input);
        const map = await source.read();
        check(map.run.controller === "wda" && map.run.status === "complete" &&
          map.run.id === id && map.run.build.gitCommit === commit &&
          map.run.createdAt === timestamp && map.screens.length, "invalid phone run");
        product = map.run.bundleId;
        const allowed = new Set(files);
        for (const artifact of map.artifacts) {
          check(/^artifacts\/(screenshots|videos)\/[a-zA-Z0-9_-]+\.(webp|mp4)$/.test(artifact.path) &&
            allowed.has(artifact.path), "invalid phone media");
        }
        check(!(await validateMap(map, source)).length, "invalid phone map");
        const urls = new Map();
        for (const artifact of map.artifacts) {
          const file = artifact.path;
          urls.set(file, await save(path.join(input, file), file, path.extname(file), artifact));
        }
        for (const screen of map.screens) {
          const clip = screen.clips?.at(-1);
          const obs = map.observations.find(o => o.id === screen.observationIds.at(-1));
          const poster = urls.get(map.artifacts.find(a => a.id === obs?.screenshotArtifactId)?.path);
          check(poster && (!clip || urls.has(clip.src)), "missing phone media");
          const extras = clip ? await derivatives(path.join(stage, clip.src), screens.length, map, clip) : {};
          screens.push({ ...extras, ...(clip?.markers && { markers: clip.markers }), name: screen.id, title: screen.title, route: screen.route, poster, ...(clip && { clip: urls.get(clip.src) }) });
        }
        const enriched = path.join(stage, ".map.json");
        write(enriched, map);
        await save(enriched, "screen-map.json", ".bin");
        fs.unlinkSync(enriched);
        if (files.includes("history.json")) await save(path.join(input, "history.json"), "history.json", ".bin");
      }
      const groups = new Map();
      for (const file of v.phone ? [] : walk(media)) {
        if (!/\.(png|webp|jpe?g|mov|mkv|mjpeg|mjpg|mp4)$/i.test(file)) continue;
        const source = path.join(media, file);
        const name = file.replace(/\.[^.]+$/, "");
        const kind = /\.(mov|mkv|mjpeg|mjpg|mp4)$/i.test(file)
          ? "video"
          : "still";
        const group = groups.get(name) ?? {};
        check(!group[kind], "ambiguous screen " + name);
        group[kind] = source;
        groups.set(name, group);
      }
      for (const [name, { video, still }] of groups) {
        const screen = { name };

        const cues = path.join(media, name + ".markers.json");
        if (video && stat(cues)?.isFile()) screen.markers = readMarkers(cues);
        for (const clip of [false, true]) {
          if (clip && !video) continue;
          const ext = clip ? ".mp4" : ".webp";
          const out = path.join(stage, ".encode" + ext);
          convert(clip ? video : (still ?? video), out, clip);
          screen[clip ? "clip" : "poster"] = await save(
            out,
            "media/" + screens.length + ext,
            ext,
          );
          if (clip) Object.assign(screen, await derivatives(out, screens.length));
          fs.unlinkSync(out);
        }
        screens.push(screen);
      }
      check(screens.length, "no media");
      const record = {
        owned: [...walk(stage)],
        schema: 1,
        id,
        timestamp,
        commit,
        branch,
        pr,
        repository,
        ...(pr && { prTitle, baseBranch, headBranch: branch, headSha: commit }),
        native,
        ...(v.phone && { map: "screen-map.json", product }),
        screens: screens.map(screen => canonicalCapture(screen, product, repository)),
      };
      write(path.join(stage, "run.json"), record);
      fs.chmodSync(stage, 0o755);
      fs.renameSync(stage, path.join(runs, id));
      return publish(store, records(store));
    } finally {
      fs.rmSync(stage, { recursive: true, force: true });
    }
  },
);
