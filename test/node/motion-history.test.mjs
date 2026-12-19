import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { startViewerServer } from "../../dist/map/viewer-server.js";
import { ExploreStore, recordObservation } from "../../dist/map/store.js";
import { emptyMap } from "../helpers/map-store-fixture.mjs";
import schema from "../../schema/build-catalog.v1.schema.json" with { type: "json" };

const clip = { id: "intro", src: "artifacts/intro.mp4", mimeType: "video/mp4", fps: 30, durationMs: 200 };

test("v1 catalogs accept both legacy builds and motion metadata", () => {
  const valid = new Ajv2020().compile(schema);
  const catalog = {
    contract: "expo.explore.build-catalog.v1", name: "test",
    currentBuildId: "b", defaultBaselineBuildId: "a",
    builds: ["a", "b"].map(id => ({ id, version: id, mapDir: id, kind: "build" })),
    comparisons: [{ baselineBuildId: "a", currentBuildId: "b", path: "diff.json" }],
  };
  assert.ok(valid(catalog));
  catalog.historyPath = "history.json";
  catalog.builds[1].clips = [clip];
  assert.ok(valid(catalog));
  catalog.builds[1].clips = [{ ...clip, fps: 0 }];
  assert.equal(valid(catalog), false);
});

test("video ranges, validators and history use the viewer session and verified artifacts", async t => {
  const root = await mkdtemp(join(tmpdir(), "explore-motion-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new ExploreStore(root);
  const createdAt = new Date().toISOString();
  const map = emptyMap("Motion");
  await store.initialize(map, false);
  await recordObservation({ store, map, screenId: "home", title: "Home", elements: [], parseWarnings: [],
    explicitFingerprint: "home", surfaceScope: "app", start: true, terminal: false, depth: 0 });
  for (const state of [...map.screens, ...map.variants, ...map.observations]) state.clips = [clip];
  const sha256 = createHash("sha256").update("abcdef").digest("hex");
  for (const [id, mimeType] of [["mp4", "video/mp4"], ["webm", "video/webm"], ["mov", "video/quicktime"]]) {
    const path = "artifacts/intro." + id;
    await writeFile(join(root, path), "abcdef");
    map.artifacts.push({ id, path, mimeType, kind: "video", sha256, bytes: 6, createdAt });
  }
  await store.write(map);
  const viewer = await startViewerServer({ root, port: 0 });
  t.after(() => viewer.close());
  const cookie = (await fetch(viewer.url)).headers.get("set-cookie").split(";")[0];
  const get = (path, headers = {}) => fetch(viewer.url + "api/" + path, { headers: { cookie, ...headers } });
  for (const { path, mimeType } of map.artifacts) {
    const url = "artifacts/" + path + "?sha256=" + sha256;
    const partial = await get(url, { range: "bytes=1-3" });
    assert.equal(partial.status, 206);
    assert.equal(partial.headers.get("content-type"), mimeType);
    assert.equal(partial.headers.get("accept-ranges"), "bytes");
    assert.equal(partial.headers.get("content-range"), "bytes 1-3/6");
    assert.equal(partial.headers.get("content-length"), "3");
    assert.match(partial.headers.get("cache-control"), /immutable/);
    assert.equal(await partial.text(), "bcd");
    const etag = partial.headers.get("etag");
    assert.equal((await get(url, { "if-none-match": etag })).status, 304);
    assert.equal(await (await get(url, { range: "bytes=-2" })).text(), "ef");
    assert.equal(await (await get(url, { range: "bytes=2-" })).text(), "cdef");
    assert.equal(await (await get(url, { range: "bytes=2-", "if-range": '"old"' })).text(), "abcdef");
    const multi = await get(url, { range: "bytes=0-1,4-5" });
    assert.equal(multi.status, 206);
    assert.match(multi.headers.get("content-type"), /^multipart\/byteranges/);
    const body = await multi.text();
    assert.equal(body.length, Number(multi.headers.get("content-length")));
    assert.match(body, /0-1\/6\r\n\r\nab\r\n/);
    assert.match(body, /4-5\/6\r\n\r\nef\r\n/);
    for (const range of ["bytes=6-", "bytes=-0", "bytes=3-2", "bytes=oops"]) {
      const bad = await get(url, { range });
      assert.equal(bad.status, 416);
      assert.equal(bad.headers.get("content-range"), "bytes */6");
    }
  }
  assert.equal((await fetch(viewer.url + "api/history")).status, 401);
  assert.equal((await get("history")).status, 404);
  const history = {
    runs: ["a", "b"].map(runId => ({ runId, commitSha: runId.repeat(40), timestamp: createdAt,
      catalogPath: runId + "/catalog.json" })),
    screenRevisions: { home: ["a", "b"] },
  };
  await writeFile(join(root, "history.json"), JSON.stringify(history));
  assert.deepEqual(await (await get("history")).json(), history);
  history.screenRevisions.home.push("missing");
  await writeFile(join(root, "history.json"), JSON.stringify(history));
  assert.equal((await get("history")).status, 500);
});
