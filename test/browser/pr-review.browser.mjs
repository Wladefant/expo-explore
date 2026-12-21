import test from "node:test";
import { readFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";

for (const viewer of [false, true]) {
  test(
    (viewer ? "Viewer" : "Atlas") + " deep links pair screens and sync clips",
    async (t) => {
      const browser = await chromium.launch();
      t.after(() => browser.close());
      const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
      });
      const base = {
        id: "base",
        branch: "development",
        commit: "abcdef0",
        changedScreens: [],
      };
      const head = {
        id: "head",
        branch: "feature",
        headBranch: "feature",
        commit: "1234567",
        pr: 17,
        baselineRunId: "base",
        changedScreens: ["Home", "New"],
        modifiedScreens: ["Home"],
        addedScreens: ["New"],
        unchangedScreens: ["Same"],
      };
      const captures = [base, head].map(({ id }) => ({
        run: id,
        poster: "/favicon.svg",
      }));
      const history = {
        runs: [base, head],
        screens: {
          Home: captures.map((r) => ({ ...r, clip: "/motion.webm" })),
          New: [captures[1]],
          Same: captures,
        },
      };
      const clip = await readFile("test/browser/motion.webm");
      await page.route("https://atlas.test/**", (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path.endsWith("/history.json"))
          return route.fulfill({ json: history });
        if (path.endsWith("/motion.webm")) {
          const offset = Number(
            route
              .request()
              .headers()
              .range?.match(/bytes=(\d+)/)?.[1] ?? 0,
          );
          return route.fulfill({
            status: 206,
            body: clip.subarray(offset),
            contentType: "video/webm",
            headers: {
              "Accept-Ranges": "bytes",
              "Content-Range":
                "bytes " + offset + "-" + (clip.length - 1) + "/" + clip.length,
            },
          });
        }
        if (path.endsWith("/favicon.svg"))
          return route.fulfill({ path: "viewer/public/favicon.svg" });
        if (path === "/review.mjs")
          return route.fulfill({
            path: "atlas-service/review.mjs",
            contentType: "application/javascript",
          });
        if (path === "/")
          return route.fulfill({
            path: viewer
              ? "dist/viewer/index.html"
              : "atlas-service/atlas.html",
          });
        return route.fulfill({ path: "dist/viewer" + path });
      });
      await page.goto("https://atlas.test/?pr=17&screen=Home");
      await expect(
        page.getByText("1 changed · 1 added · 1 unchanged"),
      ).toBeVisible();
      await expect(page.getByText(/Before · development/)).toBeVisible();
      await expect(page.locator("video")).toHaveCount(2);
      await page.getByRole("button", { name: "Play" }).click();
      await expect
        .poll(() =>
          page
            .locator("video")
            .evaluateAll((v) => v.every((m) => m.currentTime > 0)),
        )
        .toBe(true);
      await page.getByRole("button", { name: "Pause" }).click();
      await page.getByRole("slider").fill("0.5");
      await expect
        .poll(() =>
          page.locator("video").evaluateAll((v) => v.map((m) => m.currentTime)),
        )
        .toEqual([0.5, 0.5]);
      await page.getByLabel("Screen filter").selectOption("all");
      await page.getByLabel("Screen", { exact: true }).selectOption("Same");
      await expect(page.locator("figure img")).toHaveCount(2);
      await page.getByLabel("Screen", { exact: true }).selectOption("New");
      await expect(page.getByText("No baseline capture")).toBeVisible();
      await page.goBack();
      await expect(page.getByLabel("Screen", { exact: true })).toHaveValue(
        "Same",
      );
    },
  );
}
