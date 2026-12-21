import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { createBrowserVite } from "../helpers/browser-vite.mjs";

const entry = `
import { createRoot } from "react-dom/client";
import { MotionComparePlayer } from "/src/components/compare/motion-compare-player.tsx";
const pin = { screenId: "home", canonicalScreenId: "home", runId: "new", blobSha: "a".repeat(64) };
const clip = { id: "tap", src: window.clip, fps: 10, pin };
createRoot(document.getElementById("root")).render(
  <MotionComparePlayer pair={{before: {...clip, pin: {...pin, runId: "old"}}, after: clip}} onFallback={() => document.title = "failed"} />
);
`;

for (const fallback of [false, true]) {
  test("motion controls share playback, scrubbing and stepping " + (fallback ? "with rAF" : "with video callbacks"),
    t => exercisePlayer(t, fallback));
}

async function exercisePlayer(t, fallback) {
  const vite = await createBrowserVite(t, {
    configFile: false, root: fileURLToPath(new URL("../../viewer", import.meta.url)),
    logLevel: "error", esbuild: { jsx: "automatic" }, server: { host: "127.0.0.1", port: 0 },
    // This virtual entry does not use index.html. Avoid scanning the entire viewer.
    optimizeDeps: { entries: [], include: ["react", "react-dom", "react-dom/client"] },
    plugins: [{
      name: "motion-fixture",
      resolveId: id => id === "/motion.tsx" ? id : undefined,
      load: id => id === "/motion.tsx" ? entry : undefined,
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          if (request.url !== "/") return next();
          response.setHeader("Content-Type", "text/html");
          response.end('<!doctype html><div id="root" style="display:flex;height:600px"></div><script type="module" src="/motion.tsx"></script>');
        });
      },
    }],
  });
  await vite.listen();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.on("pageerror", e => t.diagnostic(e.message));
  if (fallback) await page.addInitScript(() => { delete HTMLVideoElement.prototype.requestVideoFrameCallback; });
  // Two seconds of solid blue VP8 at 10 fps.
  const bytes = await readFile(new URL("./motion.webm", import.meta.url));
  await page.addInitScript(src => { window.clip = src; }, "data:video/webm;base64," + bytes.toString("base64"));
  const pins = [];
  await page.route("**/api/pins**", route => {
    const req = route.request();
    if (req.method() === "GET") return route.fulfill({ json: pins.filter(p => p.runId === new URL(req.url()).searchParams.get("runId")) });
    const data = req.postDataJSON();
    const pin = pins.find(p => p.id === data.id) ?? { ...data, id: "thread", messages: [], status: "open" };
    if (!data.id) pins.push(pin);
    if (data.body) pin.messages.push({ id: String(pin.messages.length), body: data.body, author: { name: "Reviewer" } });
    if (data.status) pin.status = data.status;
    return route.fulfill({ json: pin });
  });
  await page.goto("http://127.0.0.1:" + vite.httpServer.address().port);
  const videos = page.locator("video");
  const times = () => videos.evaluateAll(nodes => nodes.map(v => v.currentTime));
  await expect(page.getByText("Play", { exact: true })).toBeEnabled();
  await page.getByLabel("Timeline").evaluate(input => {
    input.valueAsNumber = 0.5;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  assert.deepEqual(await times(), [0.5, 0.5]);
  const layer = page.getByLabel("Place pin on after");
  await expect(layer).toBeVisible();
  const box = await layer.boundingBox();
  await layer.click({ position: { x: box.width * .75, y: box.height * .5 } });
  await page.getByLabel("Comment").fill("Check this frame");
  await page.getByText("Save pin").click();
  const marker = page.getByLabel("after pin at 500 ms");
  await expect(marker).toBeVisible();
  assert.equal(pins[0].frameIndex, 5);
  assert.ok(Math.abs(pins[0].xNorm - .75) < .01);
  await page.getByLabel("Next frame").click();
  await marker.click();
  assert.deepEqual(await times(), [.5, .5]);
  await page.getByLabel("Comment").fill("Agreed");
  await page.getByText("Reply", { exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await marker.click();
  await expect(page.getByText("Agreed", { exact: false })).toBeVisible();
  await page.getByText("Resolve", { exact: true }).click();
  await expect(marker).toHaveCount(0);
  await page.getByText("Open · 0").click();
  await expect(marker).toBeVisible();
  await page.getByText("A 0.00").click();
  await page.keyboard.press("ArrowRight");
  assert.deepEqual(await times(), [0.6, 0.6]);
  await page.keyboard.press("[");
  assert.deepEqual(await times(), [0.5, 0.5]);
  await page.getByText("Side-by-side").click();
  await expect(videos.last()).toHaveCSS("position", "static");
  await page.getByText("Onion skin").click();
  await page.getByText("Difference").click();
  await expect(videos.last()).toHaveCSS("mix-blend-mode", "difference");
  await page.getByText("Swipe").click();
  await expect(page.getByLabel("Swipe divider")).toBeVisible();
  await page.getByLabel("Speed").selectOption("0.5");
  await page.getByText("Play", { exact: true }).click();
  await expect.poll(async () => Math.min(...await times())).toBeGreaterThan(0.6);
  await layer.click({ position: { x: box.width * .75, y: box.height * .6 } });
  await expect.poll(() => videos.evaluateAll(nodes => nodes.every(v => v.paused))).toBe(true);
  await page.getByText("Close", { exact: true }).click();
  await page.getByText("Play", { exact: true }).click();
  assert.deepEqual(await videos.evaluateAll(nodes => nodes.map(v => v.playbackRate)), [0.5, 0.5]);
  await videos.last().evaluate(v => { v.currentTime = 0.1; });
  await expect.poll(async () => {
    const [before, after] = await times();
    return Math.abs(before - after);
  }).toBeLessThan(0.016);
  await page.locator("#root").evaluate(el => { el.style.transform = "translateY(2000px)"; });
  await expect.poll(() => videos.evaluateAll(nodes => nodes.every(v => v.paused && !v.hasAttribute("src") && v.readyState === 0))).toBe(true);
  await page.locator("#root").evaluate(el => { el.style.transform = ""; });
  await expect.poll(() => videos.evaluateAll(nodes => nodes.every(v => !v.paused && v.readyState >= 2))).toBe(true);
}
