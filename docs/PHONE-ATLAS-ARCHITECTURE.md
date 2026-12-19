# Phone Atlas

A physical iPhone run starts with an app already in the foreground. Each action needs a live target and an observed destination. The output is a replayable Explore map and a history index. Pass an Atlas data directory to ingest the completed bundle in the same command.

## Quick start

Use Node 24.12+, FFmpeg and ffprobe with H.264 support. Run `npm ci` and `npm run build` from this checkout. Use an exclusively reserved synthetic QA device with notifications off and no personal content. Never share the WDA port with another batch. A session creation may replace its owner.

1. Start WebDriverAgent and forward its control port to 127.0.0.1:18100. For example, with [go-ios](https://github.com/danielpaulus/go-ios) run `ios forward 18100 8100` in a dedicated terminal.
2. Run `node dist/phone/cli.js forward` in a second terminal for the MJPEG stream. This runs `ios forward 9100 9100`. Use `--port 19100` and pass `--mjpeg http://127.0.0.1:19100` to capture on another host port. Keep both services local.
3. Put the English development build on Child Home. Use the actual installed app's commit for APP_SHA. Choose a new output directory outside the Atlas store. The store needs hard links and directory symlink permissions. Windows cannot atomically replace an existing directory symlink. During publication, readers may briefly see a missing current pointer. Run build-history.mjs to recover after interruption.

```sh
node dist/phone/cli.js run --commit APP_SHA --flow collections --output .explore/qa1 --root .explore/atlas
```

The packaged binary is `phone-atlas`. Without `--root`, capture stays local. Run `phone-atlas publish --output .explore/qa1 --root .explore/atlas` to ingest a completed capture later, including on an Atlas host with this revision installed. Use a distinct store per app. No network upload, live deployment or credential handling occurs. Use `node dist/cli.js view --dir .explore/qa1` for local inspection.

The HeyLoLo preset includes `collections`, `voice` and `explorer` from Child Home and `parent` from the open Parent PIN gate. Prepare permissions first. The parent flow is restricted to synthetic test accounts. The fixture name alone enters the action log. Video and posters can still contain private content. Review the bundle before sharing. The preset is based on English accessibility labels and still needs a device walkthrough.

## Onboard another app

Save the following as a local JSON file. Replace the bundle, start anchor, button and unique destination marker with values from your app. Use `--app my-app.json --flow details`. Give each screen a distinct stable title. Reuse its title on the return trip.

```json
{
  "bundleId": "org.example.demo",
  "flows": {
    "details": {
      "start": "Home",
      "ready": "home-heading",
      "steps": [
        { "tap": "show-details", "to": "Details", "expect": "details-heading" },
        { "tap": "Back", "to": "Home", "expect": "home-heading" }
      ]
    }
  }
}
```

String targets match a test ID or exact name/label. For localized or nested elements, use `{"labelContains":"Details"}`, `{"predicate":"name == 'details' AND visible == 1"}` or `{"chain":"**/XCUIElementTypeButton[1]"}`. Use trusted presets only. A step can also use `"swipe":"up"` in place of tap. Pick expectations unique to the destination. A persistent tab title alone can match before navigation.

## SDK

```ts
import { WdaClient, encodeClip } from "@expo/explore/phone";

const phone = await new WdaClient({ bundleId: "org.example.demo" }).start();
try {
  const clip = await phone.navigate("show-details", "details-heading");
  console.log(await encodeClip(clip, "local-clip"));
} finally {
  await phone.close();
}
```

Use `captureFlow` for the whole graph. The lower-level SDK exposes `waitFor`, `tap`, `navigate`, `type`, `swipe`, `background(ms)` and `waitUntilSettled`. Await actions serially. Tap, type and swipe return a timed frame slice. Backgrounding discards the ring until the target is foreground again.

## How evidence moves

- One WDA session handles a run. A 15-second keepalive and a single reconnect on invalid sessions or transport failures cover reads. A lost action response is ambiguous and never replayed. The foreground bundle is checked immediately before mutation and after the action. WDA cannot make a foreground check and a subsequent click atomic. Stop if anything else takes over the phone.
- [Native queries](https://github.com/appium/WebDriverAgent/blob/master/WebDriverAgentLib/Commands/FBFindElementCommands.m) resolve live element IDs. Only a missed string query needs the 750 ms JSON tree cache. Any mutation invalidates it. The fallback resolves a unique match through a fresh query. No cached coordinates are tapped.
- [Session settings](https://github.com/appium/WebDriverAgent/blob/master/WebDriverAgentLib/Commands/FBSessionCommands.m) request 60 fps at JPEG quality 85. The recorder timestamps delivered frames with a monotonic clock and retains at most 20 seconds or 192 MiB. A missing, stalled or closed stream switches to serial WDA screenshots. The label records fallback use. Missing pre-roll, failed fresh reads or a settle timeout abort the action.
- Grayscale thumbnails at 48 by 96 detect motion. A change above ten levels in over 0.5% of pixels resets the stable period. At least four samples, 250 ms quiet and 400 ms observation are required. Continuous movement can time out after six seconds. Use a deterministic screen and a unique anchor for repeatable comparisons.
- The window runs from 400 ms before dispatch through 300 ms after settling. FFmpeg uses variable timestamps, yuv420p and faststart. The default encoder is libx264. Use `--codec h264_nvenc` only with a compatible FFmpeg build and GPU. The WebP poster is the final frame. Reported fps equals decoded frame count divided by the exact window in seconds. This measures delivery, including repeated content. It cannot certify display refresh or device rendering performance.
- ExploreStore validates the graph and registers media with hashes. Each destination screen owns its inbound clips. Attempts link observations, transitions link attempts and the journey keeps order. A failed run leaves an incomplete local map and cannot be ingested. Restart from the initial anchor with a new directory.
- Phone ingest validates the map, preserves relative artifact paths, hard-links content-addressed blobs and reuses the already encoded video. Each run contains screen-map.json and history.json. The service keeps its gallery history.json and builds history.v1.json for retained phone runs. Its catalogPath points to the map entry point. The static gallery plays the latest inbound clip for each screen. Explore comparison needs two builds and their comparison catalog to show MotionComparePlayer.

## Benchmark and acceptance

Run `node --test test/node/phone-atlas.test.mjs atlas-service/pipeline.test.mjs` after building. The loopback benchmark performs 100 successful semantic lookups in one session with zero tree downloads. A per-action session and XML strategy would require 100 sessions and 100 tree downloads for that workload. These are request counts. One Windows loopback run under concurrent test load took 1,114 ms for 100 guarded lookups. The test prints elapsed time on the host. A deterministic five-frame, 500 ms sample must report 10 fps. The integration test checks decoded H.264 duration, faststart, WebP, both schemas and a return edge.

Measure real speed separately on the same phone, build and flow. Compare median and p95 lookup time, observed fps, largest frame gap, fallback events and time to completed ingest. Inspect motion and confirm no missed destination or system interaction. No 100-fold wall-clock speedup or sustained 60 fps is claimed without those measurements.
