import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { read, write } from "./store.mjs";

test("web before/after stays separate from phone history through rebuild", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-web-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const root = join(dir, "data"),
    input = join(dir, "input");
  mkdirSync(input);
  write(join(input, "web-run.json"), {
    captures: [
      { url: "/home?tab=private", screenshot: "home.png" },
      {
        url: "/home",
        breakpoint: "tablet",
        fullPage: true,
        screenshot: "home.png",
      },
    ],
  });
  const cli = (name, ...args) =>
    execFileSync(process.execPath, [
      fileURLToPath(new URL(name + ".mjs", import.meta.url)),
      "--root",
      root,
      ...args,
    ]);
  for (const [id, color, day] of [
    ["base", "red", 1],
    ["head", "blue", 2],
  ]) {
    execFileSync("ffmpeg", [
      "-loglevel",
      "error",
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=" + color + ":s=32x32",
      "-frames:v",
      "1",
      join(input, "home.png"),
    ]);
    cli(
      "ingest-run",
      "--adapter",
      "web",
      "--input",
      input,
      "--repository",
      "example/site",
      "--id",
      id,
      "--commit",
      id === "base" ? "abcdef0" : "abcdef1",
      "--timestamp",
      "2026-01-0" + day,
      ...(id === "base"
        ? ["--branch", "main"]
        : ["--pr", "42", "--branch", "feature"]),
    );
  }
  cli("build-history");
  const history = read(join(root, "history.json"));
  assert.equal(history.runs[1].baselineRunId, "base");
  assert.equal(history.runs[1].modifiedScreens.length, 2);
  assert.equal(JSON.stringify(history).includes("tab=private"), false);
  for (const chain of Object.values(history.screens)) {
    assert.equal(chain.length, 2);
    assert.equal(chain[0].canonicalId, "web/home");
    assert.notEqual(chain[0].poster, chain[1].poster);
  }
  assert.deepEqual(read(join(root, "history.v1.json")), {
    runs: [],
    screenRevisions: {},
  });
});
