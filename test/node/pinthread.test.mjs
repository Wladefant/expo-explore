import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startViewerServer } from "../../dist/map/viewer-server.js";
import { pinSchema, normalizedPoint, videoPoint } from "../../dist/contracts/pinthread.js";
import { createMapStore } from "../helpers/map-store-fixture.mjs";
import { githubComment, toPinthread } from "../../atlas-service/pinthread-sync.mjs";

test("media-relative coordinates and zero-based frames", () => {
  const box = { left: 20, top: 100, width: 400, height: 200 };
  assert.deepEqual(normalizedPoint(120, 250, box), { xNorm: .25, yNorm: .75 });
  assert.equal(normalizedPoint(19, 100, box), undefined);
  assert.deepEqual(videoPoint(.599, 10), { timeMs: 599, frameIndex: 5 });
  assert.deepEqual(videoPoint(0), { timeMs: 0 });
});

test("session-only pin creation, isolation, replies, resolution and safe export", async t => {
  const dir = await mkdtemp(join(tmpdir(), "explore-pins-"));
  const old = process.env.EXPO_EXPLORE_PINS_ROOT;
  process.env.EXPO_EXPLORE_PINS_ROOT = join(dir, "pins");
  t.after(async () => {
    if (old === undefined) delete process.env.EXPO_EXPLORE_PINS_ROOT;
    else process.env.EXPO_EXPLORE_PINS_ROOT = old;
    await rm(dir, { recursive: true, force: true });
  });
  await createMapStore(dir, "Pins");
  const server = await startViewerServer({ root: join(dir, ".explore"), port: 0 });
  t.after(() => server.close());
  const url = server.url + "api/pins";
  for (const method of ["GET", "POST", "PATCH"]) assert.equal((await fetch(url, { method })).status, 401);
  const cookie = (await fetch(server.url)).headers.get("set-cookie").split(";")[0];
  const send = (method, data, headers) => fetch(url, { method,
    headers: { cookie, "content-type": "application/json", ...headers }, body: JSON.stringify(data) });
  const list = async target => (await fetch(url + "?" + new URLSearchParams(target), { headers: { cookie } })).json();
  const target = { screenId: "01_home.png", canonicalScreenId: "home", runId: "a", blobSha: "a".repeat(64) };
  const draft = { ...target, xNorm: .25, yNorm: .75, category: "fix", body: "/private/secret-token", ...videoPoint(.5, 10) };
  assert.equal((await send("POST", draft, { origin: "https://example.com" })).status, 403);
  for (const change of [{ xNorm: 1.1 }, { role: "owner" }, { body: " " }, { frameIndex: -1 }])
    assert.equal((await send("POST", { ...draft, ...change })).status, 400);
  const created = await send("POST", draft);
  assert.equal(created.status, 201);
  const pin = pinSchema.parse(await created.json());
  assert.equal(pin.frameIndex, 5);
  assert.equal(pin.canonicalScreenId, "child-home");
  assert.deepEqual(await list({ ...target, runId: "b" }), []);
  const id = pin.id;
  await Promise.all(["one", "two"].map(body => send("PATCH", { id, body })));
  assert.equal((await send("PATCH", { id, status: "resolved" })).status, 200);
  const [saved] = await list(target);
  assert.equal(saved.messages.length, 3);
  assert.equal(toPinthread(saved).resolved, true);
  assert.equal(toPinthread(saved).anchor.x, .25);
  assert.doesNotMatch(githubComment(saved).body, /private|secret-token/);
  assert.match(githubComment(saved).body, /frame 5/);
});
