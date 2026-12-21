import { inventory, read } from "../files.mjs";
import path from "node:path";
import { check, viewport } from "../types.mjs";

const presets = new Map([
  ["desktop", { width: 1440, height: 900 }],
  ["tablet", { width: 768, height: 1024 }],
  ["mobile-web", { width: 390, height: 844 }],
]);

function pathname(raw) {
  check(typeof raw === "string" && raw.trim(), "missing URL");
  const url = new URL(raw, "https://atlas.invalid/");
  check(["http:", "https:"].includes(url.protocol), "invalid URL");
  return url.pathname.replace(/\/+$/, "") || "/";
}

export const web = {
  surfaceType: "web",
  normalizeKey(raw) {
    return "web" + pathname(raw);
  },
  detectFrame: () => "browser",
  capture(row) {
    if (row.surfaceType === "web" && row.canonicalId) return row;
    const routeOrUrl = pathname(row.url ?? row.routeOrUrl);
    const canonicalId = this.normalizeKey(routeOrUrl);
    const breakpoint = row.breakpoint ?? (row.viewport ? "custom" : "desktop");
    const size = viewport(row.viewport ?? presets.get(breakpoint));
    const browser = row.browser ?? "chromium";
    const fullPage = row.fullPage ?? false;
    check(
      typeof browser === "string" &&
        /^[\w.-]+$/.test(browser) &&
        typeof breakpoint === "string" &&
        /^[\w.-]+$/.test(breakpoint) &&
        typeof fullPage === "boolean",
      "invalid browser metadata",
    );
    const variant = [
      browser,
      size.width + "x" + size.height,
      size.deviceScaleFactor ?? 1,
      fullPage ? "full" : "viewport",
    ].join("-");
    return {
      surfaceType: "web",
      frame: this.detectFrame(row),
      routeOrUrl,
      canonicalId,
      viewport: size,
      metadata: { browser, breakpoint, fullPage },
      name: canonicalId + "@" + variant,
      title: routeOrUrl + " · " + variant,
    };
  },
  async ingestRun(input, options = {}) {
    check(!options.phone && !options.media, "expected standalone browser run");
    const files = new Set(inventory(input));
    check(
      files.has("web-run.json") && !files.has("export-manifest.json"),
      "expected web-run.json",
    );
    const { captures } = read(path.join(input, "web-run.json"));
    check(Array.isArray(captures) && captures.length, "missing captures");
    const seen = new Set();
    function media(file, pattern) {
      check(
        typeof file === "string" && files.has(file) && pattern.test(file),
        "invalid browser media",
      );
      return path.join(input, file);
    }
    const entries = captures.map((row) => {
      check(
        !row.surfaceType && !row.canonicalId,
        "expected raw browser capture",
      );
      const capture = this.capture(row);
      check(!seen.has(capture.name), "duplicate browser capture");
      seen.add(capture.name);
      const still =
        row.screenshot && media(row.screenshot, /\.(png|webp|jpe?g)$/i);
      const video = row.video && media(row.video, /\.(webm|mov|mp4)$/i);
      check(still || video, "missing browser media");
      return { capture, still, video };
    });
    return {
      entries,
      stage: ({ repository }) => ({ native: false, product: repository }),
    };
  },
};
