import test from "node:test";
import { chromium, expect } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { createBrowserVite } from "../helpers/browser-vite.mjs";

const poster = "/blobs/sha256/" + "a".repeat(64) + ".webp";

for (const viewer of [true, false]) {
  test(
    (viewer ? "Viewer" : "Atlas") + " releases compare and export",
    async (t) => {
      const browser = await chromium.launch();
      t.after(() => browser.close());
      const page = await browser.newPage();
      await page.route("https://atlas.test/**", (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path.endsWith("history.json"))
          return route.fulfill({
            json: {
              runs: [{ id: "ota4" }, { id: "ota5" }],
              screens: { launch: [{ run: "ota5", poster }] },
            },
          });
        if (path.endsWith(".webp"))
          return route.fulfill({ path: "viewer/public/favicon.svg" });
        if (path === "/releases")
          return route.fulfill({
            path: viewer
              ? "dist/viewer/index.html"
              : "atlas-service/atlas.html",
          });
        if (path.endsWith(".mjs"))
          return route.fulfill({
            path: path.startsWith("/src/")
              ? path.slice(1)
              : "atlas-service" + path,
            contentType: "application/javascript",
          });
        return route.fulfill({ path: "dist/viewer" + path });
      });
      await page.goto("https://atlas.test/releases");
      await expect(page.getByText("Added · launch")).toBeVisible();
      const download = page.waitForEvent("download");
      await page.getByText("Export Markdown").click();
      expect((await download).suggestedFilename()).toBe("release-changelog.md");
      await page.getByLabel("Before").selectOption("ota5");
      await expect(page.getByText("No visual changes.")).toBeVisible();
      await page.getByLabel("After").selectOption("ota4");
      await expect(page.getByText("Removed · launch")).toBeVisible();
    },
  );
}

test("Compare switches between a matched Figma export, overlay and ordinary split", async (t) => {
  const entry = `
    import {createRoot} from "react-dom/client";
    import {CompareSection} from "/src/components/compare/compare-section.tsx";
    import {TooltipProvider} from "/src/components/shared/tooltip.tsx";
    import "/src/styles.css";
    const screen = {id:"launch",title:"Launch",route:"/"};
    const diff = {map:{run:{bundleId:"heylolo"},screens:[screen]},screens:new Map([["launch",{
      id:"launch",status:"modified",reviewerChanges:[],changeSummary:"",beforeScreenshot:"/before.svg",afterScreenshot:"/after.svg",
    }]])};
    createRoot(document.getElementById("root")).render(<TooltipProvider><CompareSection
      screenId="launch" index={{screens:new Map([["launch",screen]])}} order={[screen]}
      diff={diff} picker={{open:false}} onSelectScreen={()=>{}} /></TooltipProvider>);
  `;
  const vite = await createBrowserVite(t, {
    configFile: false,
    root: fileURLToPath(new URL("../../viewer", import.meta.url)),
    logLevel: "error",
    esbuild: { jsx: "automatic" },
    plugins: [
      {
        name: "figma-fixture",
        resolveId: (id) => (id === "/fixture.tsx" ? id : undefined),
        load: (id) => (id === "/fixture.tsx" ? entry : undefined),
      },
    ],
    server: { host: "127.0.0.1", port: 0 },
  });
  await vite.listen();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.on("pageerror", (error) => t.diagnostic(error.message));
  await page.route("**/", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: '<div id="root"></div><script type="module" src="/fixture.tsx"></script>',
    }),
  );
  await page.route("**/api/atlas/*.json", (route) =>
    route.fulfill({
      json: {
        screens: {
          launch: [{ sourceName: "public__40000822-7725__launch", poster }],
        },
      },
    }),
  );
  await page.route(/\.(svg|webp)$/, (route) =>
    route.fulfill({
      path: "viewer/public/favicon.svg",
      contentType: "image/svg+xml",
    }),
  );
  await page.goto("http://127.0.0.1:" + vite.httpServer.address().port + "/");
  const mode = page.getByLabel("Figma comparison");
  await mode.selectOption("split", { timeout: 10000 });
  await expect(page.locator("figcaption")).toHaveText([
    "Figma",
    "Before",
    "After",
  ]);
  await mode.selectOption("overlay");
  await page.getByRole("slider").fill("75");
  await expect(
    page.locator('[data-side="after"] img[alt="Figma reference"]'),
  ).toHaveCSS("opacity", "0.75");
  await mode.selectOption("off");
  await expect(page.locator("figcaption")).toHaveText(["Before", "After"]);
});
