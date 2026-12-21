# Atlas reviews in Pinthread

Atlas stores immutable evidence, groups comparable revisions and renders the
before/after pair. Pinthread owns projects, threads, replies, approval state and
issue links. Use one Pinthread project per repository and one stable review page
per pair. Keep the Pinthread thread ID alongside the Atlas anchor in the host
integration. Importing a run does not send data to a Pinthread server.

## Import browser evidence

Save Playwright screenshots and optional finalized videos under one directory.
Write `web-run.json` there using paths relative to that directory.

```json
{
  "captures": [
    { "url": "https://app.example.org/settings?tab=billing", "screenshot": "desktop.png", "breakpoint": "desktop" },
    { "url": "/settings", "screenshot": "tablet.png", "breakpoint": "tablet", "fullPage": true },
    { "url": "/settings", "screenshot": "narrow.png", "video": "narrow.webm", "breakpoint": "mobile-web", "browser": "webkit" },
    { "url": "/pricing", "screenshot": "pricing.png", "viewport": { "width": 1280, "height": 800, "deviceScaleFactor": 2 } }
  ]
}
```

For example, use `await page.screenshot({path: "run/tablet.png", fullPage: true})`
after setting the viewport to 768 by 1024. The importer takes the capture
dimensions and mode from the manifest. Supply the actual browser and viewport.
Defaults are Chromium and desktop (1440 by 900). Mobile web uses 390 by 844.
A full-page image retains the entire document. The viewport badge describes
the layout viewport even when the image is taller.

From the package root with FFmpeg on PATH, run the following command once per
run with a unique ID, source commit and capture time.

```sh
node atlas-service/ingest-run.mjs --adapter web --input ./run --root ./atlas --repository example/site --branch main --id base --timestamp 2026-01-01T10:00:00Z --commit abcdef0
```

For the next capture, pass the feature branch, `--pr 42 --base-branch main`
and a later timestamp. The existing store verifies and deduplicates media,
then chooses a baseline within the project and surface. The page above has
canonical ID `web/settings`. The history key also includes browser, width,
height, scale and full-page mode to avoid comparing incompatible layouts.
URL credentials, origin, query and fragment are discarded. Paths are case
sensitive. Use separate projects for distinct sites and sanitize paths and
media before import. Duplicate variants in a run are rejected.

## Adapter boundary

`resolveAdapter(type)` from `@expo/explore/adapters` selects the Node importer.
`normalizeKey` identifies the logical surface, `detectFrame` chooses chrome,
and `capture` creates a history entry. `ingestRun(inputDir, options)` returns
media entries plus a staging callback for the store. Only the store publishes
runs. Component and desktop entries support frameless presentation through
the registry. They have no file importer yet.

Omitting the adapter selects mobile. Existing loose evidence, verified native
exports and `--phone` WDA maps retain their original ingestion commands.
Only phone maps contribute to `history.v1.json`. Legacy captures can lack a
viewport. Use measured dimensions when pinning them. For loose Revyl or
TestFlight evidence, optionally supply `mobile-run.json` alongside the images.

```json
{"platform":"ios","controller":"revyl","source":"TestFlight","deviceModel":"iPhone 13","viewport":{"width":390,"height":844,"deviceScaleFactor":3},"safeArea":{"top":47,"bottom":34},"statusBarHeight":47,"fontScale":1}
```

Insets are in logical points. The mobile plugin checks declared geometry and
font scale for validity. It cannot infer font fidelity from pixels.

## Attach a Pinthread point

Checked against Pinthread revision `ccbb8ed7`, specifically
`packages/pinthread/src/types.ts` (Anchor) and `src/anchor-capture.ts`.
Pinthread uses fractional coordinates relative to the selected element and
absolute page coordinates as a fallback. Target a stable selector on the
visible media itself. Exclude browser chrome, phone borders and letterboxing.
For a full-page still use the entire rendered image rectangle.

```js
import { pinthreadSurfaceAnchor, toPinthreadAnchor } from "@expo/explore/pinthread";

const surface = pinthreadSurfaceAnchor({
  ...capture, runId: capture.run, beforeRunId: "base", afterRunId: "head",
  xPct: (event.clientX - rect.left) / rect.width,
  yPct: (event.clientY - rect.top) / rect.height,
  ...(video && {timestampMs: Math.round(video.currentTime * 1000)})
});
const anchor = toPinthreadAnchor(surface, {
  selector: "#after-media", left: rect.left + scrollX, top: rect.top + scrollY,
  width: rect.width, height: rect.height, viewportWidth: innerWidth
});
```

Both fractions are inclusive from 0 to 1. The converter emits a zero-area
Pinthread point. Store `surface` with the thread ID and the history variant
key in the host. Pass `anchor` to the Pinthread integration. On replay, load
the same pair and variant, select the recorded side by run ID and seek after
video metadata loads. Preserve timestamp zero. Treat a missing run as
unavailable so the pin cannot silently move to a newer capture.
