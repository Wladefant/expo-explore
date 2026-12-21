import assert from "node:assert/strict";
import test from "node:test";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { chromium, expect } from "@playwright/test";
import { startViewerServer } from "../../dist/map/viewer-server.js";
import { createBuildWorkspaceFixture } from "../helpers/build-workspace-fixture.mjs";

test("CompareStage pins survive reload in an authenticated workspace", async t => {
  const fixture = await createBuildWorkspaceFixture();
  const old = process.env.EXPO_EXPLORE_PINS_ROOT;
  process.env.EXPO_EXPLORE_PINS_ROOT = join(fixture.root, "pins");
  t.after(async () => {
    if (old === undefined) delete process.env.EXPO_EXPLORE_PINS_ROOT;
    else process.env.EXPO_EXPLORE_PINS_ROOT = old;
    await rm(fixture.root, { recursive: true, force: true });
  });
  const server = await startViewerServer({ root: fixture.currentRoot, catalog: fixture.catalogPath, port: 0 });
  t.after(() => server.close());
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.on("pageerror", e => t.diagnostic(e.message));
  await page.goto(server.url + "compare?screen=current-profile");
  await page.getByLabel("Pin after", { exact: true }).click();
  const layer = page.getByLabel("Place pin on after");
  const box = await layer.boundingBox();
  await layer.click({ position: { x: box.width * .75, y: box.height * .25 } });
  await page.getByLabel("Comment").fill("Check this label");
  const result = page.waitForResponse(r => r.request().method() === "POST" && r.url().endsWith("/api/pins"));
  await page.getByText("Save pin").click();
  const pin = await (await result).json();
  assert.equal(pin.runId, fixture.currentMap.run.id);
  assert.ok(Math.abs(pin.yNorm - .25) < .01);
  assert.equal(pin.timeMs, undefined);
  await page.reload();
  await page.getByLabel("View after pin 1").click();
  await expect(page.getByText("Check this label", { exact: false })).toBeVisible();
});
