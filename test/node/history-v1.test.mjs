import assert from "node:assert/strict";
import test from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import schema from "../../schema/history.v1.schema.json" with { type: "json" };
import { groupsFor, readHistory, revisionKeys } from "../../viewer/src/hooks/history.ts";

function run(i) {
  return {
    runId: "run-" + i, commitSha: "abc123", timestamp: new Date(Date.UTC(2026, 0, i + 1)).toISOString(),
    catalogPath: i + "/catalog.json",
  };
}

test("history v1 joins by run ID even when commits repeat and runs arrive out of order", () => {
  const history = {
    runs: [{ ...run(1), product: "Demo", branch: "main", prNumber: 42 }, run(0)],
    screenRevisions: { home: ["run-0", "run-1"] },
  };
  const rows = readHistory(history);
  const common = { id: "home", name: "home", sha: "abc123", poster: "", video: "", changed: false };
  assert.deepEqual(rows, [
    { ...common, run: "run-0", date: run(0).timestamp, product: "App", branch: "", pr: "" },
    { ...common, run: "run-1", date: run(1).timestamp, product: "Demo", branch: "main", pr: "42" },
  ]);
  assert.deepEqual(revisionKeys(rows), ["run-0", "run-1"]);
  assert.deepEqual(readHistory({ ...history, schemaVersion: 1 }), rows);
  assert.deepEqual(readHistory({ runs: history.runs, screenRevisions: { home: ["missing"], bad: null } }), []);
});

test("52 runs expand to 4,964 revisions with sparse screen coverage", () => {
  const runs = Array.from({ length: 52 }, (_, i) => run(i));
  const ids = runs.map(run => run.runId);
  const screenRevisions = Object.fromEntries(Array.from({ length: 95 }, (_, i) => ["screen-" + i, ids]));
  screenRevisions.extra = ids.slice(-24);
  const history = { schemaVersion: 1, runs, screenRevisions };
  const validate = new Ajv2020().compile(schema);
  assert.ok(validate(history));
  assert.equal(validate({ ...history, schemaVersion: 2 }), false);
  const rows = readHistory(history);
  assert.equal(rows.length, 4964);
  assert.equal(new Set(rows.map(row => row.run)).size, 52);
  assert.equal(groupsFor(rows, new URLSearchParams()).length, 96);
  assert.deepEqual(rows.filter(row => row.id === "extra").map(row => row.run), ids.slice(-24));
});

test("inline captures keep their metadata without duplicate indexed rows", () => {
  const rows = readHistory({
    runs: [{ runId: "one", sha: "abc", screens: [{ id: "home", screenshotUrl: "/home.png" }] }],
    screenRevisions: { home: ["one"] },
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].poster, "/home.png");
});
