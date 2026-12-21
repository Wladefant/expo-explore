import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { read, write } from "./store.mjs";

test("PR ingest, backfill, exact base comparison and public markdown", (t) => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "pr-review-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, "store");
  const input = path.join(dir, "input");
  fs.mkdirSync(input);
  const cli = (name, ...args) =>
    execFileSync(
      process.execPath,
      [
        fileURLToPath(new URL(name + ".mjs", import.meta.url)),
        "--root",
        root,
        ...args,
      ],
      { encoding: "utf8", stdio: "pipe" },
    );
  const ingest = (id, day, ...args) =>
    cli(
      "ingest-run",
      "--input",
      input,
      "--id",
      id,
      "--timestamp",
      "2026-01-0" + day + "T00:00:00Z",
      "--commit",
      "abcdef0",
      ...args,
    );
  const generate = (name, color) =>
    execFileSync("ffmpeg", [
      "-y",
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=" + color + ":size=64x64:rate=5",
      "-frames:v",
      name.endsWith("png") ? "1" : "3",
      path.join(input, name),
    ]);
  const metadata = path.join(dir, "pr.json");
  write(metadata, {
    number: 17,
    title: "Private title " + dir,
    repository: "owner/app",
    head: { ref: "feature", sha: "abcdef0" },
    base: { ref: "development" },
    token: "secret",
  });
  generate("Home.png", "blue");
  generate("Home.mp4", "blue");
  generate("New screen.png", "blue");
  generate("secret-token.png", "blue");
  generate("Settings.png", "blue");
  ingest("head", 6, "--pull-request", metadata);
  const head = () =>
    read(path.join(root, "history.json")).runs.find((r) => r.id === "head");
  assert.equal(head().baselineRunId, null);
  assert.match(cli("pr-comment", "--pr", "17"), /Awaiting/);
  assert.throws(() => ingest("invalid", 5, "--pr", "-2"));
  assert.throws(() => ingest("wrong", 5, "--head-sha", "1234567"));
  ingest(
    "other",
    5,
    "--repository",
    "owner/app",
    "--pr",
    "18",
    "--branch",
    "development",
  );
  ingest("future", 7, "--repository", "owner/app", "--branch", "development");
  ingest("unrelated", 5, "--branch", "development");
  ingest("fallback", 4, "--repository", "owner/app", "--branch", "main");
  assert.equal(head().baselineRunId, "fallback");
  ingest("old", 1, "--repository", "owner/app", "--branch", "development");
  fs.unlinkSync(path.join(input, "New screen.png"));
  fs.unlinkSync(path.join(input, "secret-token.png"));
  generate("Home.mp4", "red");
  ingest("base", 3, "--repository", "owner/app", "--branch", "development");
  cli("build-history");
  const run = head();
  assert.equal(run.pr, 17);
  assert.equal(run.prTitle, "Private title " + dir);
  assert.equal(run.headSha, "abcdef0");
  assert.equal(run.headBranch, "feature");
  assert.equal(run.baseBranch, "development");
  assert.equal(run.baselineRunId, "base");
  assert.deepEqual(run.modifiedScreens, ["Home"]);
  assert.deepEqual(run.addedScreens, ["New screen", "secret-token"]);
  assert.deepEqual(run.unchangedScreens, ["Settings"]);
  assert.deepEqual(run.changedScreens, ["Home", "New screen", "secret-token"]);
  const comment = cli("pr-comment", "--pr", "17");
  assert.ok(
    comment.includes("https://atlas.wladefant.de/?pr=17&screen=New%20screen"),
  );
  assert.ok(comment.includes("?pr=17&screen=Home"));
  assert.ok(comment.includes("&screen=" + Object.keys(run.screenAliases)[0]));
  assert.ok(!comment.includes(dir));
  assert.doesNotMatch(comment, /secret|Private|Settings|blobs/);
});
