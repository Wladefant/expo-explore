#!/bin/sh
set -eu
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'if [ -f "$tmp/nginx.pid" ]; then kill "$(cat "$tmp/nginx.pid")"; sleep 1; fi; rm -rf "$tmp"' EXIT
mkdir "$tmp/input" "$tmp/logs"
ffmpeg -v error -f lavfi -i color=blue:size=64x64 -t 1 "$tmp/input/demo.mov"
node ingest-run.mjs --root "$tmp/data" --input "$tmp/input" --id demo --commit abcdef0 --timestamp 2026-01-01T00:00:00Z
cp atlas.html topology.mjs atlas.mjs review.mjs "$tmp/"
chmod 755 "$tmp"
sed -e "s|/data|$tmp/data|g;s|/usr/share/nginx/html|$tmp|g;s/listen 4310/listen 127.0.0.1:14312/" nginx.conf > "$tmp/server.conf"
echo "pid $tmp/nginx.pid; error_log stderr; events {} http { client_body_temp_path body; proxy_temp_path proxy; fastcgi_temp_path fastcgi; uwsgi_temp_path uwsgi; scgi_temp_path scgi; access_log off; include $tmp/server.conf; }" > "$tmp/nginx.conf"
nginx -e stderr -p "$tmp/" -c nginx.conf
url=http://127.0.0.1:14312
curl -fsS "$url/" | grep -q '<h1>Atlas'
curl -fsS "$url/review.mjs" | grep -q mountReview
curl -fsS -H 'Accept-Encoding: gzip' -D "$tmp/headers" -o /dev/null "$url/map"
grep -i 'Content-Encoding: gzip' "$tmp/headers"
curl -fsS "$url/api/status" | grep -q '"ok":true'
curl -fsS "$url/history.v1.json" | grep -q '"runs"'
curl -fsSI "$url/history.json" | grep -i 'Cache-Control: no-cache'
curl -fsS "$url/healthz" | grep -q '^ok$'
curl -fsS "$url/history.json" | grep -q demo
curl -fsS "$url/atlas.mjs" | grep -q topology
curl -fsS "$url/topology.mjs" | grep -q topology
curl -fsS "$url/history.v1.json" | grep -q screenRevisions
clip=$(basename "$tmp"/data/blobs/sha256/*.mp4)
curl -fsS -D "$tmp/headers" -o "$tmp/response" -r 0-15 "$url/blobs/sha256/$clip"
grep -i 'Accept-Ranges: bytes' "$tmp/headers"
grep -i '206 Partial' "$tmp/headers"
grep -i 'immutable' "$tmp/headers"
grep -i 'Content-Range: bytes 0-15/' "$tmp/headers"
test "$(wc -c < "$tmp/response")" = 16
test "$(curl -s -o /dev/null -w '%{http_code}' "$url/runs/current/run.json")" = 404
