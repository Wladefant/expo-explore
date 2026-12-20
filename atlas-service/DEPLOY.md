# Atlas side-by-side rollout

Review with Gemini Helium before any staging action. No changes to the old watcher, viewer, DNS or retention state are part of installation. This service serves a static history gallery, not the interactive Explore API. Keep the existing authenticated Explore backend for its session, viewer assets and /api routes. Do not expose private evidence publicly.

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
url=http://127.0.0.1:14311
curl -fsS "$url/healthz"
curl -fsS "$url/history.json" | node -pe 'JSON.parse(require("fs").readFileSync(0)).current'
curl -fsS "$url/agent/latest.json"
curl -fsS "$url/explore/catalog.json" >/dev/null
clip=$(find "$ATLAS_DATA/blobs/sha256" -name '*.mp4' -print -quit)
test -n "$clip"
curl -fsS -r 0-15 -D - -o /dev/null "$url/blobs/sha256/$(basename "$clip")"
```

Verify the expected commit, a 206 with Content-Range and playback/seeking. Behind the existing authentication route /, /review.mjs, /history.json, /blobs/sha256/, /agent/ and /explore/ to the loopback port, preserving Range and If-Range. Keep other routes unchanged. Verify the actual edge configuration and access policy before switching. Repeat the checks against https://atlas.wladefant.de from an authenticated session. Roll back by restoring the previous proxy routes first, then running `docker compose -p atlas-v2 -f docker-compose.atlas.yml down`. The legacy store remains intact.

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
