import assert from "node:assert/strict";
import test from "node:test";
import { topology, isHeyLoLo } from "../../atlas-service/topology.mjs";

const screens = [
  "welcome",
  "sign-in",
  "child-home",
  "voice-mode",
  "stories",
  "explorer",
  "collections",
  "child-settings",
  "parent-gate",
  "parent-home",
  "parent-settings",
  "subscription",
  "safety-review",
  "unknown",
].map((id) => ({ id }));
test("screenshot-only lanes are stable, separated and retain unrecognized captures", () => {
  assert.equal(isHeyLoLo({ run: { name: "voice" }, screens }), true);
  const a = topology(screens, [], 184, 420);
  assert.deepEqual(a, topology(screens.slice().reverse(), [], 184, 420));
  assert.equal(a.positions.size, screens.length);
  assert.equal(new Set([...a.positions.values()].map((p) => p.y)).size, 7);
  for (const p of a.positions.values())
    for (const q of a.positions.values()) {
      if (p !== q)
        assert.ok(Math.abs(p.x - q.x) >= 184 || Math.abs(p.y - q.y) >= 420);
    }
  for (const [from, to] of [
    ["child-home", "voice-mode"],
    ["voice-mode", "child-home"],
    ["child-home", "explorer"],
    ["child-home", "collections"],
    ["parent-gate", "parent-home"],
    ["parent-home", "parent-settings"],
    ["parent-settings", "subscription"],
  ]) {
    assert.ok(
      a.edges.some((e) => e.from === from && e.to === to && e.inferred),
      from + " to " + to,
    );
  }
});
test("recorded edges supersede hints, preserving direction and skipping missing endpoints", () => {
  const edge = { from: "child-home", to: "collections" };
  const graph = topology(
    screens,
    [edge, edge, { ...edge, to: "missing" }, { ...edge, to: edge.from }],
    160,
    316,
  );
  assert.deepEqual(
    graph.edges.filter((e) => !e.inferred),
    [{ ...edge, inferred: false }],
  );
  assert.equal(
    graph.edges.filter((e) => e.from === edge.from && e.to === edge.to).length,
    1,
  );
});
