import { topology } from "../../atlas-service/topology.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { resolveAdapter, historyCapture } from "../../adapters/registry.mjs";
import {
  pinthreadSurfaceAnchor,
  toPinthreadAnchor,
} from "../../adapters/pinthread.mjs";
import { mobileEnvironment } from "../../adapters/mobile/index.mjs";
import { groupsFor, readHistory } from "../../viewer/src/hooks/history.ts";

const web = resolveAdapter("web");

test("registry preserves legacy Expo aliases and scopes them to mobile projects", () => {
  const mobile = resolveAdapter();
  assert.equal(mobile.normalizeKey("01_home"), "child-home");
  assert.equal(
    mobile.normalizeKey("01_home", { repository: "example/app" }),
    "01_home",
  );
  assert.equal(historyCapture({ name: "01_home" }).frame, "phone");
  for (const type of ["component", "desktop"]) {
    assert.equal(resolveAdapter(type).detectFrame(), "frameless");
  }
  assert.throws(() => resolveAdapter("unknown"), /Unknown/);
});

test("browser identity excludes credentials, query and fragment and separates rendering variants", () => {
  assert.equal(
    web.normalizeKey("https://u:p@example.org/settings/?tab=billing#card"),
    "web/settings",
  );
  assert.equal(web.normalizeKey("/pricing"), "web/pricing");
  assert.throws(() => web.normalizeKey("file:///private"));
  const names = new Set();
  for (const [breakpoint, width, height] of [
    ["desktop", 1440, 900],
    ["tablet", 768, 1024],
    ["mobile-web", 390, 844],
  ]) {
    for (const fullPage of [false, true]) {
      const row = web.capture({ url: "/home", breakpoint, fullPage });
      assert.deepEqual(row.viewport, { width, height });
      assert.equal(row.frame, "browser");
      assert.equal(historyCapture(row).canonicalId, "web/home");
      names.add(row.name);
    }
  }
  assert.equal(names.size, 6);
  assert.throws(() =>
    web.capture({ url: "/", viewport: { width: 0, height: 900 } }),
  );
});

test("Playwright manifest resolves only inventoried screenshots and clips", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "browser-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const row = {
    url: "/dashboard",
    screenshot: "page.png",
    video: "page.webm",
    browser: "webkit",
    viewport: { width: 1280, height: 800, deviceScaleFactor: 2 },
  };
  for (const file of [row.screenshot, row.video])
    writeFileSync(join(dir, file), "fixture");
  const load = (...captures) => {
    writeFileSync(join(dir, "web-run.json"), JSON.stringify({ captures }));
    return web.ingestRun(dir);
  };
  const {
    entries: [entry],
  } = await load(row);
  assert.equal(entry.video, join(dir, row.video));
  assert.equal(entry.capture.viewport.deviceScaleFactor, 2);
  assert.equal(entry.capture.metadata.browser, "webkit");
  await assert.rejects(load(row, row), /duplicate/);
  await assert.rejects(
    load({ ...row, screenshot: "../page.png" }),
    /invalid browser media/,
  );
});

test("Pinthread point fractions map to rendered page geometry and preserve frame zero", () => {
  const input = {
    ...web.capture({ url: "/pricing" }),
    xPct: 0.25,
    yPct: 1,
    timestampMs: 0,
    runId: "b",
    beforeRunId: "a",
    afterRunId: "b",
  };
  const pin = pinthreadSurfaceAnchor(input);
  assert.equal(pin.timestampMs, 0);
  assert.equal(pin.beforeRunId, "a");
  assert.deepEqual(
    toPinthreadAnchor(pin, {
      selector: "#after",
      left: 10,
      top: 25,
      width: 400,
      height: 800,
      viewportWidth: 1200,
    }),
    {
      selector: "#after",
      text: "/pricing",
      x: 0.25,
      y: 1,
      width: 0,
      height: 0,
      pageX: 110,
      pageY: 825,
      viewportWidth: 1200,
    },
  );
  for (const invalid of [
    { xPct: -1 },
    { yPct: 1.01 },
    { xPct: NaN },
    { timestampMs: -1 },
    { runId: "" },
  ])
    assert.throws(() => pinthreadSurfaceAnchor({ ...input, ...invalid }));
});

test("history filter defaults old captures to mobile and keeps web metadata", () => {
  const row = web.capture({ url: "/home" });
  const rows = readHistory({
    runs: [{ id: "old" }, { id: "new" }],
    screens: { home: [{ run: "old" }], [row.name]: [{ ...row, run: "new" }] },
  });
  const filter = (type) =>
    groupsFor(rows, new URLSearchParams({ surface: type })).flat();
  assert.equal(filter("").length, 2);
  assert.equal(filter("mobile")[0].run, "old");
  assert.equal(filter("web")[0].viewport, "1440×900");
});

test("mobile geometry is measured in points and legacy input stays unspecified", () => {
  const viewport = { width: 390, height: 844, deviceScaleFactor: 3 };
  const info = mobileEnvironment({
    viewport,
    platform: "ios",
    controller: "revyl",
    source: "TestFlight",
    safeArea: { top: 47, bottom: 34 },
    fontScale: 1.2,
    statusBarHeight: 47,
  });
  assert.deepEqual(info.viewport, viewport);
  assert.equal(info.metadata.controller, "revyl");
  assert.equal(mobileEnvironment().viewport, undefined);
  assert.throws(() => mobileEnvironment({ viewport, safeArea: { top: 900 } }));
  assert.throws(() => mobileEnvironment({ viewport, fontScale: 0 }));
  assert.throws(() => mobileEnvironment({ viewport, statusBarHeight: -1 }));
});

test("web dashboards and settings never acquire mobile route hints", () => {
  const {positions, edges} = topology([
    {id:"dashboard",surfaceType:"web"}, {id:"settings",surfaceType:"web"},
    {id:"child-home",surfaceType:"mobile"},
  ], [], 160, 316);
  assert.equal(positions.get("dashboard").label, "Web pages");
  assert.deepEqual(edges, []);
});
