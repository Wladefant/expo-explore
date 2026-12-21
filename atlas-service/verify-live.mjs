import assert from "node:assert/strict";

const local = process.argv.includes("--loopback");
const origin = local ? "http://127.0.0.1:4310" : "https://atlas.wladefant.de";
const headers = { "Accept-Encoding": "gzip" };
const routes = ["/", "/map", "/history.json", "/history.v1.json",
  "/agent/latest.json", "/explore/catalog.json", "/api/status", "/healthz"];

function request(path, extra = {}) {
  return fetch(origin + path, {
    headers: extra,
    redirect: "manual",
    signal: AbortSignal.timeout(15000),
  });
}

async function checkAccess(path) {
  const response = await request(path);
  await response.body?.cancel();
  assert.ok([302, 303, 307].includes(response.status), "Expected Access login redirect");
  const login = new URL(response.headers.get("location"), origin);
  assert.ok(login.protocol === "https:" && login.hostname.endsWith(".cloudflareaccess.com")
    && login.pathname.startsWith("/cdn-cgi/access/login/"), "Unexpected login destination");
}

async function verify() {
  if (!local) {
    for (const route of routes) await checkAccess(route);
    console.log("Anonymous requests redirected to Cloudflare Access");
    if (process.argv.includes("--access-only")) return;
    const { CF_ACCESS_CLIENT_ID: id, CF_ACCESS_CLIENT_SECRET: secret } = process.env;
    assert.ok(id && secret, "Set both CF_ACCESS_CLIENT_ID and CF_ACCESS_CLIENT_SECRET for authenticated checks");
    headers["CF-Access-Client-Id"] = id;
    headers["CF-Access-Client-Secret"] = secret;
  }
  let history;
  for (const path of routes) {
    const response = await request(path, headers);
    assert.equal(response.status, 200, path + " returned " + response.status);
    const type = response.headers.get("content-type") ?? "";
    if (path === "/" || path === "/map") {
      assert.match(type, /^text\/html/);
      assert.equal(response.headers.get("content-encoding"), "gzip");
      assert.match(await response.text(), /<html/i);
      const session = response.headers.getSetCookie().find(c => c.startsWith("expo_explore_session_"));
      if (session) headers.Cookie = session.split(";")[0];
    } else if (path === "/healthz") {
      assert.match(await response.text(), /^(ok\s*$|\{"ok":true\}\s*$)/);
    } else {
      assert.match(type, /^application\/json/);
      const data = await response.json();
      assert.ok(data && typeof data === "object");
      if (path.startsWith("/history")) {
        assert.match(response.headers.get("cache-control") ?? "", /no-cache/);
        assert.ok(Array.isArray(data.runs));
        if (path === "/history.json") history = data;
      }
    }
    console.log("200", path);
  }
  const clip = Object.values(history.screens).flat().find(r => r.clip)?.clip;
  assert.ok(/^\/blobs\/sha256\/[a-f0-9]{64}\.mp4$/.test(clip), "No published clip");
  if (!local) await checkAccess(clip);
  const response = await request(clip, { ...headers, Range: "bytes=0-15", "Accept-Encoding": "identity" });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("accept-ranges"), "bytes");
  assert.match(response.headers.get("content-range") ?? "", /^bytes 0-15\/\d+$/);
  assert.match(response.headers.get("cache-control") ?? "", /public, max-age=31536000, immutable/);
  assert.equal((await response.arrayBuffer()).byteLength, 16);
  console.log("206 immutable clip range");
}

// Avoid logging response bodies, redirect URLs, cookies or credentials.
verify().catch(error => {
  console.error(error.code === "ERR_ASSERTION" && !error.generatedMessage
    ? error.message : "Atlas verification failed after the last reported check");
  process.exitCode = 1;
});
