import { walk } from "../adapters/files.mjs";
import { resolveAdapter } from "../adapters/registry.mjs";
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
    "-an",
    "-map_metadata",
    "-1",
    ...settings,
    out,
  ]);
  check(stat(out)?.size, "empty media");
}

await run(
  {
    phone: { type: "boolean" },
    adapter: str,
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
    const adapter = resolveAdapter(v.adapter);
    const { entries, stage: stageRun, sourceSha } = await adapter.ingestRun(input, v);
    const { id } = v;
    const metadata = v["pull-request"] ? read(v["pull-request"]) : {};
    const number = metadata.number ?? v.pr;
    const pr = number ? Number(number) : null;
    check(!number || (/^[1-9]\d*$/.test(number) && Number.isSafeInteger(pr)), "invalid PR");
    check(!v["pull-request"] || (pr && metadata.head?.sha && metadata.base?.ref && metadata.head.ref), "incomplete PR metadata");
    check(!v.pr || Number(v.pr) === pr, "PR mismatch");
    const branch = metadata.head?.ref ?? v["head-branch"] ?? v.branch ?? null;
    const headSha = metadata.head?.sha ?? v["head-sha"];
    const repository = metadata.repository ?? metadata.base?.repo?.full_name ?? v.repository ?? adapter.defaultRepository;
    check(repository && /^[\w.-]+\/[\w.-]+$/.test(repository), "invalid repository");
    const prTitle = metadata.title ?? v["pr-title"] ?? "";
    const baseBranch = metadata.base?.ref ?? v["base-branch"] ?? null;
    for (const field of [branch, baseBranch, prTitle])
      check(field === null || typeof field === "string", "invalid PR label");
    check(
      id && valid(id) && !stat(path.join(runs, id)),
      "invalid or duplicate id",
    );
    const timestamp = new Date(v.timestamp).toISOString();
    const commit = sourceSha ?? v.commit ?? headSha;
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
    try {
      const screens = [];
      const details = await stageRun({ id, commit, timestamp, repository, save, screens });
      for (const { capture, video, still } of entries) {
        const screen = { ...capture };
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
        ...details,
        surfaceType: adapter.surfaceType,
        screens: screens.map(screen => adapter.capture(screen, { product: details.product, repository })),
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
