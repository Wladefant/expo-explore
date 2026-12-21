import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { createBrowserVite } from "../helpers/browser-vite.mjs";

const entry = `
import { createRoot } from "react-dom/client";
import { MotionComparePlayer } from "/src/components/compare/motion-compare-player.tsx";
const clip = { id: "tap", src: window.clip, fps: 10, peaks: [0, 0.5, 1],
  frameTimeline: [{ atMs: 200, gapMs: 33, motionDelta: 0 }, { atMs: 800, gapMs: 70, motionDelta: 0.6 }],
  markers: [{ kind: "tts_first_audio", atMs: 400 }] };
createRoot(document.getElementById("root")).render(
  <MotionComparePlayer pair={{before: clip, after: clip}} onFallback={() => document.title = "failed"} />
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
  if (fallback) await page.addInitScript(() => { delete HTMLVideoElement.prototype.requestVideoFrameCallback; });
  // Two seconds of solid blue VP8 at 10 fps.
  const bytes = await readFile(new URL("./motion.webm", import.meta.url));
  await page.addInitScript(src => { window.clip = src; }, "data:video/webm;base64," + bytes.toString("base64"));
  await page.goto("http://127.0.0.1:" + vite.httpServer.address().port);
  const videos = page.locator("video");
  const times = () => videos.evaluateAll(nodes => nodes.map(v => v.currentTime));
  await expect(page.getByText("Play", { exact: true })).toBeEnabled();
  await page.getByText(/Jump to worst jank/).click();
  assert.deepEqual(await times(), [0.8, 0.8]);
  await page.getByText("B · tts first audio").click();
  assert.deepEqual(await times(), [0.4, 0.4]);
  await expect(page.getByLabel("Audio waveform")).toBeVisible();
  for (const [name, muted] of [["Before", [false, true]], ["After", [true, false]], ["Mute", [true, true]]]) {
    await page.getByRole("button", { name: "Audio " + name }).click();
    assert.deepEqual(await videos.evaluateAll(nodes => nodes.map(v => v.muted)), muted);
  }
  await page.getByLabel("Timeline").evaluate(input => {
    input.valueAsNumber = 0.5;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  assert.deepEqual(await times(), [0.5, 0.5]);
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
