import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { read, digest, write } from "./store.mjs";

test("native inventory, codecs, backfill, rebuild, shared and unique retention", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const root = dir + "/data",
    input = dir + "/input",
    media = dir + "/media";
  for (const d of [input + "/agent", input + "/explore", media])
    fs.mkdirSync(d, { recursive: true });
  const files = {};
  for (const f of ["agent/latest.json", "explore/catalog.json"]) {
    const p = input + "/" + f;
    write(p, {
      commit_sha: "abcdef0",
      provenance_verified: true,
      provenance_status: "verified_git_tree",
    });
    files[f] = { bytes: fs.statSync(p).size, sha256: await digest(p) };
  }
  write(input + "/export-manifest.json", {
    contract: "heylolo-evidence.native-export.v1",
    native_workspace_valid: true,
    source_sha: "abcdef0",
    files,
  });
  const cli = (cmd, ...args) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          fileURLToPath(new URL(cmd + ".mjs", import.meta.url)),
          "--root",
          root,
          ...args,
        ],
        { stdio: "pipe" },
      ),
    );
  const ingest = (id, date) =>
    cli(
      "ingest-run",
      "--input",
      input,
      "--media",
      media,
      "--id",
      id,
      "--timestamp",
      "2026-12-0" + date + "T00:00:00Z",
      "--branch",
      "main",
      "--pr",
      "4",
    );
  const generate = (file, color) =>
    execFileSync("ffmpeg", [
      "-y",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=" + color + ":size=64x64:rate=5",
      "-frames:v",
      file.endsWith("png") ? "1" : "3",
      media + "/" + file,
    ]);
  for (const ext of ["png", "mkv", "mov", "mjpeg", "mp4"])
    generate(ext === "png" ? "01_home.png" : ext + "." + ext, "blue");
  execFileSync("ffmpeg", ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=64x64:rate=12",
    "-f", "lavfi", "-i", "sine=frequency=440", "-t", "1", media + "/mp4.mp4"]);
  const markers = [{ kind: "tts_first_audio", atMs: 125 }, { kind: "sfx", atMs: 500 }];
  write(media + "/mp4.markers.json", markers);
  ingest("new", 3);
  ingest("middle", 2);
  const stored = read(root + "/runs/new/run.json").screens.find(s => s.name === "child-home");
  assert.equal(stored.sourceName, "01_home");
  assert.equal(stored.flow, 2);
  generate("01_home.png", "red");
  ingest("old", 1);
  const history = () => read(root + "/history.json");
  assert.deepEqual(
    history().runs.map((r) => r.changedScreens.length),
    [5, 1, 0],
  );
  assert.equal(history().current, "new");
  assert.equal(history().currentBuildId, "new");
  assert.equal(history().defaultBaselineBuildId, "middle");
  for (const name of ["mov", "mjpeg", "mp4", "mkv"]) {
    const rev = history().screens[name][0];
    const data = fs.readFileSync(root + rev.clip);
    assert.ok(fs.readFileSync(root + rev.strip).includes("WEBP"));
    if (name === "mp4") {
      assert.ok(data.includes("mp4a"));
      assert.deepEqual(rev.markers, markers);
      assert.equal(Math.max(...rev.peaks), 1);
      assert.ok(fs.readFileSync(root + rev.preview).includes("ANIM"));
    } else assert.equal(rev.peaks, undefined);
    assert.ok(
      data.indexOf("moov") > 0 &&
        data.indexOf("moov") < data.indexOf("mdat") &&
        data.includes("avc1"),
    );
    assert.ok(fs.readFileSync(root + rev.poster).includes("WEBP"));
    assert.ok(fs.statSync(root + rev.clip).nlink >= 4);
  }
  const link = root + "/runs/current";
  fs.unlinkSync(link);
  fs.symlinkSync("old", link);
  assert.throws(() => cli("prune-runs", "--apply"));
  cli("build-history");
  assert.equal(fs.readlinkSync(link), "new");
  const prune = (...args) => cli("prune-runs", "--keep", "1", ...args);
  const foreign = root + "/runs/old/foreign";
  fs.writeFileSync(foreign, "preserve");
  assert.throws(() => prune("--apply"));
  fs.unlinkSync(foreign);
  const preview = prune("--dry-run");
  assert.equal(preview.blobs, 1);
  assert.ok(preview.estimatedBytes > 0);
  assert.ok(fs.existsSync(root + "/runs/old"));
  assert.throws(() => prune("--keep", "0", "--apply"));
  assert.deepEqual(prune("--apply").remove, ["old", "middle"]);
  assert.equal(prune().blobs, 0);
  assert.equal(history().runs.length, 1);
  assert.ok(fs.existsSync(root + history().screens.mov[0].clip));
  fs.appendFileSync(input + "/agent/latest.json", " ");
  assert.throws(() => ingest("bad", 4));
  assert.equal(history().current, "new");
  assert.ok(!fs.existsSync(root + "/runs/bad"));
});
