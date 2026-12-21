# Atlas side-by-side rollout

Review with Gemini Helium before any staging action. No changes to the old watcher, viewer, DNS or retention state are part of installation. This service serves an interactive Screen Map backed by static history indexes, not the interactive Explore API. Keep the existing authenticated Explore backend for its session, viewer assets and /api routes. Do not expose private evidence publicly.

## Prepare

After approval, on akamai-iad-staging use a reviewed checkout of this branch. Run from atlas-service on Linux with Node 22+, FFmpeg with libx264 and libwebp, nginx, curl and Docker Compose. Use a single local filesystem supporting hardlinks and atomic rename. Use only trusted, sanitized exports and recordings. Source files must be immutable during ingestion. The service strips audio and metadata from derivatives. Native originals remain byte-identical on disk. Check free space for unique originals, derivatives and temporary copies.

```sh
set -eu
umask 022
base=/opt/wladefant-explore
export ATLAS_DATA="$base/atlas-v2"
test ! -e "$ATLAS_DATA"
mkdir "$ATLAS_DATA"
du -sh "$base/data/runs"
df -h "$base"
node --test pipeline.test.mjs
sh smoke.sh
docker compose -p atlas-v2 -f docker-compose.atlas.yml config --quiet
```

## Publish each completed capture

Call this block after the evidence native exporter finishes, including for historical backfills. Supply RUN_ID (unique letters, digits, dashes or underscores starting with an alphanumeric), CAPTURED_AT (ISO UTC), BRANCH, PR (empty for main), EXPORT (full validated native export) and MEDIA (directory of approved screenshots and recordings). Never use the watcher's five-file agent-only archive. Keep the old watcher on the legacy root only. No timer is installed here.

```sh
: "${EXPORT:?}" "${MEDIA:?}" "${RUN_ID:?}" "${CAPTURED_AT:?}" "${BRANCH:?}"
test -f "$EXPORT/export-manifest.json"
node ingest-run.mjs --root "$ATLAS_DATA" --input "$EXPORT" --media "$MEDIA" \
  --id "$RUN_ID" --timestamp "$CAPTURED_AT" --branch "$BRANCH" --pr "${PR:-}"
```

For media-only development use --input pointing at the recordings and --commit with the Git SHA, omitting --media. Keep this in a separate store since it lacks agent and catalog endpoints. The screen key is the relative path without extension. Match a still and video by stem or use the video's first frame. Use stable screen names across runs. A change compares the encoded poster and clip against that screen's last appearance. Missing screens in partial captures are not removals. Pin the encoder version for comparable results.

Each completed ingest rebuilds history and replaces runs/current with a relative link to the newest timestamp (ties sort by ID). Each rename is atomic individually. After an interruption confirm no writers remain before removing an empty stale .atlas-lock with rmdir. Inspect hidden ingest scratch directories separately. Rebuild both pointers before retention.

```sh
node build-history.mjs --root "$ATLAS_DATA"
docker compose -p atlas-v2 -f docker-compose.atlas.yml up -d --wait
url=http://127.0.0.1:4310
curl -fsS "$url/healthz"
curl -fsS "$url/history.json" | node -pe 'JSON.parse(require("fs").readFileSync(0)).current'
curl -fsS "$url/agent/latest.json"
curl -fsS "$url/explore/catalog.json" >/dev/null
clip=$(find "$ATLAS_DATA/blobs/sha256" -name '*.mp4' -print -quit)
test -n "$clip"
curl -fsS -r 0-15 -D - -o /dev/null "$url/blobs/sha256/$(basename "$clip")"
```

Verify the expected commit, a 206 with Content-Range and playback/seeking. Keep the entire hostname behind Access, including health, status and immutable media. Route the Tunnel only to loopback and preserve Host, cookies, Range and If-Range. Never bypass Access on cache hits. The standalone nginx service serves the interactive Screen Map and PR review UI on both `/` and `/map`, plus `/atlas.mjs`, `/topology.mjs`, `/review.mjs`, `/screen-map.json`, `/runs/<run-id>/screen-map.json`, `/history.json`, `/history.v1.json`, `/blobs/sha256/`, `/agent/` and `/explore/`. Keep all other run files private. For the interactive Explore viewer, keep `/`, `/map` and its deep links, viewer assets and `/api/*` together on the existing Node origin, or mount the publication directory read-only in the Node container and set `ATLAS_DATA` to its in-container path for the same published endpoints. Node requires the viewer session from the initial document. Use distinct loopback ports for coexisting services. Keep the two history formats separate. The timeline API reads `history.v1.json` when `ATLAS_DATA` is configured. Recreate the service to pick up the module mounts and rebuild history once to index existing phone transitions. In the Screen Map, check the all-runs overview and one screenshot-only run. Jump to a screen, compare adjacent revisions, play a clip, and return to the same viewport. A dashed route is inferred and does not prove a tap. Verify the actual edge configuration and access policy before switching. Repeat the checks against https://atlas.wladefant.de from an authenticated session. Roll back by restoring the previous proxy routes first, then running `docker compose -p atlas-v2 -f docker-compose.atlas.yml down`. The legacy store remains intact.

## HeyLoLo screen history

Run `node build-history.mjs --root "$ATLAS_DATA"` after updating
`phone-atlas/apps/heylolo-screen-registry.json`. This republishes the retained
runs without rewriting their media or manifests. It cannot restore pruned or
never-ingested runs. Add `--unresolved` for a local list of unmatched run IDs
and source names. Keep this output private.

The registry uses global journey order, six flows and `parentIds` for navigation
edges. A null route denotes a design without its own native route. For shared
routes, the first entry is the default. Use Figma node IDs for ambiguous exports,
exact normalized aliases for exceptions, and whole-token prefixes in `patterns`
for related states. The longest matching prefix wins. Check the original
observation before assigning a numbered alias. Timestamps, hashes and unknown
names stay separate unless there is evidence identifying the screen.

The gallery reads `history.json`. Its `screenMap` includes uncaptured screens,
while `screens` contains only actual captures. Each resolved revision retains
`sourceName`. Multiple states from the same run remain in capture order.
The phone index lists a run only once per canonical screen.

## Retention

```sh
node prune-runs.mjs --root "$ATLAS_DATA" --keep 30 --dry-run
du -sh "$ATLAS_DATA"
```

The default is preview. After backup and review, repeat with --apply instead of --dry-run. This removes all but the newest 30 runs, including unique revisions. Choose a larger count if needed. The estimate counts logical blob bytes once, excluding metadata and filesystem overhead. External hardlinks pin blobs. Never point this tool at the legacy tree. Measure actual savings after backfill and retain a verified off-host backup before separately approving legacy retirement. The 1–2 GB goal depends on unique content and is not guaranteed.

## Review pull requests

Use one store per repository and public, stable screen IDs. Only ingest sanitized media and metadata suitable for the authenticated audience. Supply the same --repository owner/name on baseline captures as in the PR JSON (default Wladefant/heylolo-app). The review action exposes its trusted JSON path as the atlas_metadata output on the capture runner. Pass that file to ingestion on the trusted Atlas host along with approved evidence. No GitHub token is needed.

```sh
node ingest-run.mjs --root "$ATLAS_DATA" --input "$EXPORT" --media "$MEDIA" \
  --id "$RUN_ID" --timestamp "$CAPTURED_AT" --pull-request "$PR_METADATA"
node pr-comment.mjs --root "$ATLAS_DATA" --pr "$PR" > review.md
```

The JSON contains number, title, repository, base.ref, head.ref and head.sha. Alternatively pass --pr, --pr-title, --base-branch, --head-branch and --head-sha. The head must match the captured commit. Rebuild existing stores with build-history.mjs. A PR uses the latest capture at or before its timestamp for the requested development or main branch, falling back to the other branch. Without a matching target it uses the nearest of the two. The repository, product and capture format must match. Until a baseline exists the UI shows head captures only. Backfills and pruning recalculate pairs. Only screens present at the head are compared. A different poster or motion clip counts as modified. Added screens are included in Changed Only.

Open /?pr=17&screen=Home in Atlas or set EXPO_EXPLORE_ATLAS_ROOT to the trusted store directory before starting the bundled local Viewer and choose History → PR review. The local session can then read the store's history and WebP/MP4 blobs. Leave the variable unset on unrelated viewers. Links follow the latest run for the PR. The comment generator prints Markdown only and replaces unsafe screen labels with opaque IDs. Never use secrets as screen names. Run node --test atlas-service/*.test.mjs and, after npm run build, node --test test/browser/pr-review.browser.mjs.

## Edge verification

Run `node verify-live.mjs --loopback` on the origin with a native export and a clip. Run `node verify-live.mjs --access-only` to check anonymous redirects. For the full live check use `node verify-live.mjs` with CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET supplied by a trusted environment and an Access service policy. The script never follows redirects. The origin uses gzip. Brotli can be negotiated at Cloudflare.

## Pinthread reviews on the Node viewer

Keep the entire viewer origin behind Cloudflare Access. Route GET, POST and PATCH
on `/api/pins` to the same Node viewer as the document, preserving cookies, Host
and Origin. Disable caching for this route. The viewer checks the session cookie
and request origin. Its cookie is issued on document load, so never expose the
origin directly. The standalone nginx publication and embedded reports remain
read-only.

Mount a persistent named volume at `/pins` on the Node container. Keep `/data`
and `/atlas-v2` read-only. For a bind mount, grant the container's node user
write access only to the pin directory. Outside Docker, set
`EXPO_EXPLORE_PINS_ROOT` to a private per-project directory (default
`~/.expo-explore/pins`). Back up `threads.sqlite` with SQLite's backup API.
All authenticated reviewers of this viewer share its threads. Hosted comments
use an unverified Reviewer identity and local comments use Owner.

In Compare, choose + Pin on either screenshot, then select the point. Click
a video to pause and comment. Drag the divider by its handle. Use the timeline
markers to revisit a frame. Clips with declared FPS store a zero-based frame
index alongside milliseconds. Other clips seek by timestamp. Pinning requires
a verified artifact with a SHA-256 digest.

`pinthread-sync.mjs` exposes a local Pinthread thread adapter and a GitHub
issue/PR comment payload builder. Only the latter is intended for export.
It omits raw IDs, author details, and free text. Neither helper sends requests.
