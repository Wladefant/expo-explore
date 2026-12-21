import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { releaseChanges, releaseMarkdown } from "../src/contracts/releases.mjs";
import { figmaReference } from "../src/contracts/figma.ts";

const poster = "/blobs/sha256/" + "a".repeat(64) + ".webp";
const clip = poster.replace(".webp", ".mp4");
const a = { run: "ota4", poster },
  b = { run: "ota5", poster };
const history = {
  runs: [{ id: a.run }, { id: b.run }],
  screens: {
    New: [b],
    Gone: [a],
    Same: [a, { ...b, title: "Renamed" }],
    Motion: [a, { ...b, clip }],
    Multiple: [a, { ...a, clip }, { ...b, clip }, b],
    Still: [a, { ...b, poster: poster.replace("aaaa", "bbbb") }],
  },
};

test("uses all visual captures, excludes metadata and ordering changes", () => {
  const changes = releaseChanges(history, a.run, b.run);
  assert.deepEqual(
    changes.map((c) => [c.name, c.status]),
    [
      ["New", "Added"],
      ["Gone", "Removed"],
      ["Motion", "Visually Changed"],
      ["Still", "Visually Changed"],
    ],
  );
  assert.equal(releaseChanges(history, b.run, a.run)[0].status, "Removed");
  assert.throws(() => releaseChanges(history, a.run, "unknown"));
});

test("CLI exports the viewer Markdown", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "release-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, "history.json"), JSON.stringify(history));
  const output = execFileSync(
    process.execPath,
    [
      fileURLToPath(new URL("./release-changelog.mjs", import.meta.url)),
      "--root",
      root,
      "--before",
      a.run,
      "--after",
      b.run,
    ],
    { encoding: "utf8" },
  );
  assert.equal(output, releaseMarkdown(history, a.run, b.run));
  assert.ok(output.includes(clip));
  assert.doesNotMatch(output, /Same|Multiple/);
});

test("Figma uses only matched exports or explicit published images", () => {
  const source = {
    screens: { launch: [{ sourceName: "public__12-34__launch", poster }] },
  };
  assert.equal(figmaReference("launch", ["12-34"], {}, source), poster);
  assert.equal(figmaReference("launch", ["12-3"], {}, source), undefined);
  assert.equal(
    figmaReference(
      "launch",
      [],
      { screens: { launch: { figmaImage: poster } } },
      {},
    ),
    poster,
  );
  assert.equal(
    figmaReference(
      "launch",
      [],
      { screens: { launch: { figmaImage: "https://example.com" } } },
      {},
    ),
    undefined,
  );
});
