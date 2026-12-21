import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { createMapStore, addScreen } from "../helpers/map-store-fixture.mjs";
import { startViewerServer } from "../../dist/map/viewer-server.js";

async function open(t) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  page.on("pageerror", (error) => t.diagnostic(error.stack));
  return page;
}

test("static screenshot history supports search, compare, motion and run selection", async (t) => {
  const page = await open(t);
  const runs = ["old", "new"].map((id, i) => ({
    id,
    timestamp: "2026-02-0" + (i + 1) + "T00:00:00Z",
  }));
  const history = {
    runs,
    screens: {
      "child-home": [
        { run: "old", poster: "/one.webp" },
        { run: "new", poster: "/two.webp", clip: "/clip.mp4" },
      ],
      collections: [{ run: "new", poster: "/three.webp" }],
    },
  };
  await page.route("https://atlas.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/history.json") return route.fulfill({ json: history });
    if (path === "/" || path.endsWith(".mjs"))
      return route.fulfill({
        contentType: path === "/" ? "text/html" : "application/javascript",
        body: await readFile(
          "atlas-service" + (path === "/" ? "/atlas.html" : path),
        ),
      });
    return route.abort();
  });
  await page.goto("https://atlas.test");
  await expect(page.locator(".node")).toHaveCount(2);
  await expect(page.locator("svg path[marker-end]")).toHaveCount(2);
  const camera = () => page.locator("#world").evaluate(el => el.style.transform);
  const fitted = await camera();
  await page.getByLabel("Zoom in").click();
  const zoomed = await camera();
  assert.notEqual(zoomed, fitted);
  await page.mouse.move(70, 180);
  await page.mouse.down();
  await page.mouse.move(155, 250, { steps: 5 });
  await page.mouse.up();
  const panned = await camera();
  assert.notEqual(panned, zoomed);
  await page.locator("canvas").click();
  assert.notEqual(await camera(), panned);
  await page.getByText("Fit", { exact: true }).click();
  assert.equal(await camera(), fitted);
  await page.getByLabel("Find a screen").fill("child");
  await page.getByText("Jump").click();
  await page.locator(".node:focus").click();
  await expect(page.locator("#strip button")).toHaveCount(2);
  await expect(page.locator("figure")).toHaveCount(2);
  await expect(page.locator("video[controls]")).toHaveAttribute(
    "src",
    "/clip.mp4",
  );
  await page.locator("#strip button").first().click();
  await expect(page.locator("figure")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.locator("select").selectOption("old");
  await expect(page.locator(".node")).toHaveCount(1);
});

test("v1 catalogs load directed transitions, posters and playable video from the run map", {
  skip: spawnSync("ffmpeg", ["-version"]).status !== 0,
}, async (t) => {
  const page = await open(t);
  const runs = [
    {
      runId: "voice",
      timestamp: "2026-01-01",
      catalogPath: "runs/voice/screen-map.json",
    },
  ];
  const hash = "a".repeat(64);
  const map = {
    run: { id: "voice" },
    screens: [
      { id: "child-home", observationIds: ["o"] },
      { id: "voice-mode", observationIds: ["o"], clips: [{ src: "clip.mp4" }] },
    ],
    observations: [{ id: "o", screenshotArtifactId: "still" }],
    artifacts: [
      { id: "still", sha256: hash },
      { path: "clip.mp4", sha256: hash },
    ],
    transitions: [{ fromScreenId: "child-home", toScreenId: "voice-mode" }],
  };
  const video = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=blue:size=64x64",
    "-t",
    "1",
    "-c:v",
    "libx264",
    "-movflags",
    "frag_keyframe+empty_moov",
    "-f",
    "mp4",
    "pipe:1",
  ]);
  await page.route("https://atlas.test/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/history.v1.json") return route.fulfill({ json: { runs } });
    if (path.endsWith("screen-map.json")) return route.fulfill({ json: map });
    if (path.endsWith(".mp4"))
      return route.fulfill({ contentType: "video/mp4", body: video });
    if (path === "/" || path.endsWith(".mjs"))
      return route.fulfill({
        contentType: path === "/" ? "text/html" : "application/javascript",
        body: await readFile(
          "atlas-service" + (path === "/" ? "/atlas.html" : path),
        ),
      });
    return route.fulfill({ status: 404 });
  });
  await page.goto("https://atlas.test");
  await expect(
    page.locator("svg path[marker-end]:not([stroke-dasharray])"),
  ).toHaveCount(1);
  await page.locator('[title="voice-mode"]').click();
  await expect(page.locator("video")).toHaveAttribute(
    "poster",
    "/blobs/sha256/" + hash + ".webp",
  );
  await page.locator("video").evaluate((v) => v.play());
  await expect
    .poll(() => page.locator("video").evaluate((v) => v.currentTime))
    .toBeGreaterThan(0);
});

test("live viewer renders inferred links and opens history from the map", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "atlas-view-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const store = await createMapStore(cwd, "HeyLoLo");
  for (const id of ["child-home", "collections"])
    await addScreen(store, {
      id,
      title: id,
      fingerprint: id,
      start: id === "child-home",
    });
  const map = await store.read();
  await writeFile(
    join(store.root, "history.v1.json"),
    JSON.stringify({
      runs: [
        {
          runId: map.run.id,
          commitSha: "a".repeat(40),
          timestamp: map.run.createdAt,
          catalogPath: "screen-map.json",
        },
      ],
      screenRevisions: {
        "child-home": [map.run.id],
        collections: [map.run.id],
      },
    }),
  );
  const server = await startViewerServer({ root: store.root, port: 0 });
  t.after(() => server.close());
  const page = await open(t);
  await page.goto(server.url);
  await expect(page.locator(".react-flow__node")).toHaveCount(2);
  await expect(page.locator(".react-flow__edge")).toHaveCount(2);
  await expect(
    page.locator('[data-navigation-provenance="inferred"]'),
  ).toHaveCount(2);
  await page.locator(".screen-node").first().click();
  await expect(page.locator("dialog.history-view")).toBeVisible();
  await expect(page.locator(".history-card")).toHaveCount(1);
  assert.equal(
    (await page.request.get(server.url + "api/history")).status(),
    200,
  );
});

test("a live inventory of screenshots without screen records remains inspectable", async (t) => {
  const cwd = await mkdtemp(join(tmpdir(), "atlas-stills-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const store = await createMapStore(cwd, "HeyLoLo");
  const map = await store.read();
  const file = join(cwd, "home.png");
  await writeFile(file, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"));
  const prepared = await store.prepareArtifact(file, "screenshot", "child-home");
  map.artifacts.push(prepared.artifact);
  await store.write(map, [prepared]);
  const server = await startViewerServer({ root: store.root, port: 0 });
  t.after(() => server.close());
  const page = await open(t);
  await page.goto(server.url);
  await page.locator(".screen-node").click();
  await expect(page.locator(".history-stage img")).toBeVisible();
  assert.equal((await store.read()).screens.length, 0);
});

test("legacy Compare links open the full canonical strip and both revision pickers", async t => {
  const { atlasWorkspace, legacy } = await import("../helpers/atlas-workspace.mjs");
  const { server } = await atlasWorkspace(t,3);
  const page = await open(t);
  for (const [i,raw] of legacy.entries()) {
    await page.goto(server.url + "compare/b10/" + raw);
    await expect(page.locator(".atlas-compare")).toContainText(["Explorer","Collections"][i]);
    await expect(page.locator(".history-card")).toHaveCount(4);
    for (const label of ["Before revision","After revision"]) {
      await expect(page.getByLabel(label).locator("option:not([disabled])")).toHaveCount(4);
    }
    await page.getByLabel("Before revision").selectOption("run-0");
    await page.getByLabel("After revision").selectOption("run-1");
    await expect(page.locator(".history-stage img")).toHaveCount(2);
    await page.goto(server.url + "map?view=history&screen=" + raw);
    await expect(page.locator("dialog .history-card")).toHaveCount(4);
  }
  await page.goto(server.url + "compare/retired/b99-03a-explorer-listening");
  await expect(page.locator(".atlas-compare .history-card")).toHaveCount(4);
  for (const view of ["screens","map"]) {
    await page.goto(server.url + view);
    const card = page.getByAltText("Screenshot of Stories").first();
    await expect(card).toBeVisible();
    await card.click();
    await expect(page.locator("dialog .history-card")).toHaveCount(1);
  }
});
