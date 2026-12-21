import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { publish, read } from "./store.mjs";
import { audit } from "./audit-consistency.mjs";

function fixture(t, name = "launch") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "audit-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const runs = path.join(root, "runs");
  const blobs = path.join(root, "blobs", "sha256");
  fs.mkdirSync(blobs, { recursive: true });
  const hash = createHash("sha256").update("image").digest("hex");
  const poster = "/blobs/sha256/" + hash + ".webp";
  const blob = path.join(blobs, hash + ".webp");
  fs.writeFileSync(blob, "image");
  fs.writeFileSync(path.join(blobs, hash + ".bin"), "image");
  const list = ["a", "b"].map((id, i) => {
    fs.mkdirSync(path.join(runs, id), { recursive: true });
    const run = {
      schema: 1,
      id,
      timestamp: new Date(i * 1000).toISOString(),
      map: "screen-map.json",
      screens: [{ name, poster }],
    };
    fs.writeFileSync(path.join(runs, id, "run.json"), JSON.stringify(run));
    fs.writeFileSync(
      path.join(runs, id, "screen-map.json"),
      JSON.stringify({
        run: { id, createdAt: run.timestamp },
        screens: [{ id: name }],
        transitions: [],
      }),
    );
    return run;
  });
  publish({ root, runs }, list);
  return { root, runs, blob, list };
}

test("published store passes, missing media fails only in strict mode", async (t) => {
  const { root, blob } = fixture(t);
  assert.deepEqual((await audit(root)).issues, []);
  fs.unlinkSync(blob);
  for (const strict of [false, true]) {
    const result = spawnSync(
      process.execPath,
      [
        fileURLToPath(new URL("./audit-consistency.mjs", import.meta.url)),
        "--root",
        root,
        ...(strict ? ["--strict"] : []),
      ],
      { encoding: "utf8" },
    );
    assert.equal(result.status, Number(strict), result.stderr);
    assert.equal(JSON.parse(result.stdout).issues[0].code, "missing-blob");
    assert.match(result.stderr, /1 issues/);
  }
});

test("a mapped batch capture passes until history splits off its raw ID", async (t) => {
  const name = "b10-01a-explorer-listening";
  const { root } = fixture(t, name);
  assert.deepEqual((await audit(root)).issues, []);
  const file = path.join(root, "history.json");
  const history = read(file);
  history.screens[name] = history.screens.explorer.splice(0, 1);
  fs.writeFileSync(file, JSON.stringify(history));
  assert.ok(
    (await audit(root)).issues.some(
      (i) => i.code === "isolated-screen" && i.subject === name,
    ),
  );
});

test("reports independent identity, media, index and pointer faults together", async (t) => {
  const { root, runs, blob, list } = fixture(t);
  fs.writeFileSync(blob, "broken");
  fs.unlinkSync(path.join(runs, "current"));
  const file = path.join(root, "history.json");
  const history = read(file);
  history.runs.reverse();
  history.screens.splash = history.screens.launch.splice(0, 1);
  fs.writeFileSync(file, JSON.stringify(history));
  const run = list[0];
  run.screens.push(run.screens[0], {
    ...run.screens[0],
    name: "b10-01a-unknown-widget",
  });
  fs.writeFileSync(path.join(runs, "a", "run.json"), JSON.stringify(run));
  const codes = (await audit(root)).issues.map((i) => i.code);
  for (const code of [
    "corrupt-blob",
    "broken-current",
    "unmapped-screen",
    "duplicate-screen",
    "isolated-screen",
    "split-or-stale-screen",
    "stale-or-unordered-runs",
    "stale-revisions",
  ])
    assert.ok(codes.includes(code), code);
});
