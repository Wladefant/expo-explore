import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Ajv2020 } from "ajv/dist/2020.js";
import sharp from "sharp";
import { captureFlow, WdaClient, jpegs, encodeClip, preset } from "../../dist/phone/index.js";
import { ExploreStore, validateMap } from "../../dist/map/store.js";

const json = async (file) => JSON.parse(await readFile(file, "utf8"));
const app = preset.parse(await json("phone-atlas/apps/heylolo.json"));
const media = { skip: ["ffmpeg", "ffprobe"].some((tool) => spawnSync(tool, ["-version"]).status !== 0) };
const image = (color) =>
  sharp({ create: { width: 64, height: 96, channels: 3, background: color } })
    .jpeg()
    .toBuffer();

async function device(t, fallback = false) {
  const frames = await Promise.all(["red", "blue"].map(image));
  const state = {
    foreground: app.bundleId,
    clicks: 0,
    sessions: 0,
    requests: [],
    expired: false,
    missing: false,
  };
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw && JSON.parse(raw);
    const route = req.url.replace(/^\/session\/s\d+/, "");
    state.requests.push({ route, body });
    function send(value, code = 200) {
      res.writeHead(code);
      res.end(JSON.stringify({ value }));
    }
    if (route === "/stream") {
      if (fallback) return send(null, 503);
      res.writeHead(200, { "content-type": "multipart/x-mixed-replace; boundary=frame" });
      const timer = setInterval(() => {
        res.write("--frame\r\nContent-Type: image/jpeg\r\n\r\n");
        res.write(frames[state.clicks % 2]);
        res.write("\r\n");
      }, 35);
      res.on("close", () => clearInterval(timer));
    } else if (route === "/session") send({ sessionId: "s" + ++state.sessions });
    else if (state.expired) {
      state.expired = false;
      send({ error: "invalid session id" }, 404);
    } else if (route === "/wda/activeAppInfo") send({ bundleId: state.foreground });
    else if (route === "/screenshot") send(frames[state.clicks % 2].toString("base64"));
    else if (route === "/element") {
      if (state.missing && !body.value.includes("resolved")) send({ error: "no such element" }, 404);
      else send({ "element-6066-11e4-a52e-4f735466cecf": "button" });
    } else if (route.startsWith("/source")) send({ children: [{ identifier: "child", name: "resolved" }] });
    else if (route === "/element/button/click") {
      state.clicks++;
      if (state.loseResponse) return res.destroy();
      send(null);
    } else if (route === "/wda/deactivateApp") send(null);
    else if (route === "/window/size") send({ width: 390, height: 844 });
    else if (["/appium/settings", "", "/element/button/value", "/wda/dragfromtoforduration"].includes(route))
      send({});
    else send({ error: "unexpected route" }, 404);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const wda = "http://127.0.0.1:" + server.address().port;
  return { state, wda, mjpeg: wda + "/stream" };
}

test("multipart markers split at every byte", async () => {
  const data = Buffer.from([1, 255, 216, 2, 255, 217, 3, 255, 216, 4, 255, 217]);
  const parts = await Array.fromAsync(
    jpegs(
      (async function* () {
        for (const byte of data) yield Buffer.from([byte]);
      })(),
    ),
  );
  assert.deepEqual(parts, [data.subarray(1, 6), data.subarray(7)]);
});

test("persistent session, snapshot cache, read reconnect, fail closed before writes", async (t) => {
  const { state, ...urls } = await device(t);
  const phone = await new WdaClient({ bundleId: app.bundleId, ...urls }).start();
  t.after(() => phone.close());
  await phone.waitFor({ chain: "**/XCUIElementTypeButton" });
  await phone.waitFor({ labelContains: "Sam's" });
  assert.equal(state.requests.find((r) => r.route === "/element").body.using, "class chain");
  const before = performance.now();
  for (let i = 0; i < 100; i++) await phone.waitFor("Home");
  t.diagnostic("100 loopback predicate lookups in " + Math.round(performance.now() - before) + " ms");
  assert.equal(state.requests.filter((r) => r.route.startsWith("/source")).length, 0);
  assert.equal(state.sessions, 1);
  state.expired = true;
  await phone.guard();
  assert.equal(state.sessions, 2);
  state.missing = true;
  await phone.waitFor("child");
  await phone.waitFor("child");
  assert.equal(state.requests.filter((r) => r.route.startsWith("/source")).length, 1);
  state.missing = false;
  state.foreground = "other";
  for (const action of [
    () => phone.tap("child"),
    () => phone.type("child", "sample"),
    () => phone.swipe("up"),
    () => phone.background(10),
  ])
    await assert.rejects(action, /foreground/);
  assert.ok(!state.requests.some((r) => /click|value|drag|deactivate/.test(r.route)));
});

test("missing stream falls back to fresh screenshots and retains post-roll", async (t) => {
  const { state, ...urls } = await device(t, true);
  const phone = await new WdaClient({ bundleId: app.bundleId, ...urls }).start();
  t.after(() => phone.close());
  const clip = await phone.tap("Collections");
  assert.ok(clip.frames.every((f) => f.source === "screenshot" && f.at >= clip.start && f.at <= clip.end));
  assert.ok(clip.end - clip.start >= 1100);
  assert.equal(state.clicks, 1);
});

test("a lost click response never replays input", async (t) => {
  const { state, ...urls } = await device(t);
  const phone = await new WdaClient({ bundleId: app.bundleId, ...urls }).start();
  try {
    state.loseResponse = true;
    await assert.rejects(phone.tap("Home"));
    assert.equal(state.clicks, 1);
  } finally {
    await phone.close();
  }
});

test("type, swipe and background use the guarded session and restart pre-roll", async (t) => {
  const { state, ...urls } = await device(t);
  const phone = await new WdaClient({ bundleId: app.bundleId, ...urls }).start();
  try {
    await phone.type("Search", "hello");
    await phone.background(1500);
    const clip = await phone.swipe("up");
    assert.ok(clip.frames.length > 1);
    const body = suffix => state.requests.find(r => r.route.endsWith(suffix)).body;
    assert.deepEqual(body("/value").value, [..."hello"]);
    assert.equal(body("/deactivateApp").duration, 1.5);
    const drag = body("/dragfromtoforduration");
    assert.ok(drag.fromY > drag.toY);
    assert.equal(state.sessions, 1);
  } finally {
    await phone.close();
  }
});

test("measured rate uses delivered frames and exact time bounds", media, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "timing-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bytes = await image("green");
  const frames = [0, 40, 100, 210, 400].map((at) => ({ at, bytes, source: "mjpeg" }));
  const result = await encodeClip({ frames, start: 0, end: 500 }, dir);
  assert.equal(result.fps, 10);
  assert.equal(result.durationMs, 500);
});

test("preset to validated map, FFmpeg video, Atlas ingest and history", media, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "phone-flow-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { state, ...urls } = await device(t);
  const output = join(dir, "bundle"),
    root = join(dir, "atlas");
  const map = await captureFlow({
    app,
    flow: "collections",
    commit: "abcdef0",
    id: "phone-test",
    output,
    root,
    ...urls,
  });
  assert.equal(state.sessions, 1);
  assert.equal(state.clicks, 2);
  assert.equal(state.requests.filter((r) => r.route.startsWith("/source")).length, 0);
  assert.equal(
    state.requests.find((r) => r.route === "/appium/settings").body.settings.mjpegServerFramerate,
    60,
  );
  assert.equal(map.transitions.length, 2);
  assert.equal(map.transitions[0].fromScreenId, map.transitions[1].toScreenId);
  const stored = join(root, "runs", "phone-test");
  const store = new ExploreStore(stored);
  const published = await store.read();
  assert.deepEqual(await validateMap(published, store), []);
  for (const [file, schema] of [
    ["screen-map", "screen-map"],
    ["history", "history"],
  ]) {
    const validate = new Ajv2020({
      strict: false,
      formats: { "date-time": (value) => Number.isFinite(Date.parse(value)) },
    }).compile(await json("schema/" + schema + ".v1.schema.json"));
    assert.ok(validate(await json(join(stored, file + ".json"))), JSON.stringify(validate.errors));
  }
  const overview = await json(join(root, "history.json"));
  assert.deepEqual(overview.runs[0].transitions, map.transitions.map(t => ({
    from: t.fromScreenId, to: t.toScreenId,
  })));
  const history = await json(join(root, "history.v1.json"));
  assert.deepEqual(history.screenRevisions[map.screens[0].id], ["phone-test"]);
  assert.ok(new Ajv2020().compile(await json("schema/history.v1.schema.json"))(history));
  for (const screen of published.screens) {
    const [clip] = screen.clips;
    assert.ok(clip.fps > 0 && clip.fps < 50 && clip.triggerAction);
    assert.ok(clip.observedFps > 0 && clip.settleMs > 0);
    assert.ok(clip.maxFrameGapMs >= clip.p95FrameGapMs);
    assert.equal(clip.jankFrameCount, clip.frameTimeline.filter(f => f.gapMs > 33).length);
    assert.ok(clip.frameTimeline.every((f, i, frames) =>
      (!i || f.atMs >= frames[i-1].atMs) && f.motionDelta >= 0 && f.motionDelta <= 1));
    for (const id of [clip.previewArtifactId, clip.stripArtifactId]) {
      const artifact = published.artifacts.find(a => a.id === id);
      assert.ok((await readFile(join(stored, artifact.path))).includes("WEBP"));
    }
    const path = join(stored, clip.src);
    const mp4 = await readFile(path);
    assert.ok(mp4.indexOf("moov") > 0 && mp4.indexOf("moov") < mp4.indexOf("mdat"));
    assert.ok((await readFile(join(stored, clip.poster))).includes("WEBP"));
    const info = JSON.parse(execFileSync("ffprobe", ["-v", "error", "-show_streams", "-of", "json", path]));
    assert.equal(info.streams[0].codec_name, "h264");
    assert.ok(Math.abs(Number(info.streams[0].duration) * 1000 - clip.durationMs) < 150);
    assert.ok((await json(join(root, "history.json"))).screens[screen.id][0].clip);
  }
});
