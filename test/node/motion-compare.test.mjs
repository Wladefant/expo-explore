import test from "node:test";
import assert from "node:assert/strict";
import { frameTime, needsSync, pairClips } from "../../viewer/src/components/compare/motion.ts";

test("motion comparison pairs matching clips only, leaving PNG-only screens alone", () => {
  const clip = { id: "tap", src: "tap.webm" };
  assert.equal(pairClips([], []), undefined);
  assert.equal(pairClips([clip], []), undefined);
  assert.equal(pairClips([clip], [{ ...clip, id: "other" }]), undefined);
  assert.deepEqual(pairClips([clip], [clip]), { before: clip, after: clip });
});

test("frame stepping snaps to the clip grid and sync corrects before 16ms", () => {
  assert.equal(frameTime(0.499, 1, 25, 2), 0.52);
  assert.equal(frameTime(0, -1, 60, 2), 0);
  assert.equal(frameTime(2, 1, 60, 2), 2);
  assert.equal(needsSync(0, 0.014), false);
  assert.equal(needsSync(0.015, 0), true);
});
