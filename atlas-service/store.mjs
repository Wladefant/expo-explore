import { historyCapture } from "../adapters/registry.mjs";
import { screenMap } from "./screen-resolver.mjs";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { randomUUID, createHash } from "node:crypto";

export const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
export const write = (file, data) =>
  fs.writeFileSync(file, JSON.stringify(data) + "\n", { flag: "wx" });
export const stat = (file) => fs.lstatSync(file, { throwIfNoEntry: false });
export function check(ok, msg) {
  if (!ok) throw new Error(msg);
}
export const valid = (id) =>
  /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}$/.test(id) && id !== "current";
export async function digest(file) {
  const hash = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest("hex");
}
export async function run(options, action) {
  const { values: v } = parseArgs({
    options: { root: { type: "string" }, ...options },
  });
  check(v.root, "--root required");
  const root = path.resolve(v.root);
  fs.mkdirSync(root, { recursive: true });
  check(stat(root).isDirectory(), "unsafe root");
  const lock = path.join(root, ".atlas-lock");
  fs.mkdirSync(lock);
  try {
    const runs = path.join(root, "runs"),
      blobs = path.join(root, "blobs", "sha256");
    for (const d of [runs, path.dirname(blobs), blobs]) {
      if (!stat(d) && !v["dry-run"]) fs.mkdirSync(d);
      check(stat(d)?.isDirectory(), "expected real directory " + d);
    }
    console.log(JSON.stringify(await action({ root, runs, blobs }, v)));
  } finally {
    fs.rmdirSync(lock);
  }
}

export function records({ runs }) {
  const result = [];
  for (const name of fs.readdirSync(runs)) {
    if (name === "current" || name.startsWith(".")) continue;
    const dir = path.join(runs, name);
    check(valid(name) && stat(dir).isDirectory(), "unexpected run " + name);
    const file = path.join(dir, "run.json");
    check(stat(file)?.isFile(), "unmanaged run " + name);
    const r = read(file);
    check(
      r.schema === 1 &&
        r.id === name &&
        new Date(r.timestamp).toISOString() === r.timestamp &&
        Array.isArray(r.screens) &&
        r.screens.length,
      "invalid run " + name,
    );
    result.push(r);
  }
  return result.sort(
    (a, b) =>
      a.timestamp.localeCompare(b.timestamp) ||
      Buffer.compare(Buffer.from(a.id), Buffer.from(b.id)),
  );
}
export function publish({ root, runs }, list) {
  check(list.length, "no runs");
  const current = list.at(-1).id;
  const chains = new Map();
  // Rebuild from capture order, including late arrivals and retention changes.
  const bases = new Map();
  const scope = (r, branch) => JSON.stringify([
    r.repository ?? "Wladefant/heylolo-app", r.surfaceType ?? "mobile", r.product, r.map, !!r.native, branch,
  ]);
  const runGroups = new Map();
  for (const run of list) {
    const groups = new Map();
    for (const capture of run.screens) {
      const screen = historyCapture(capture, run.product, run.repository);
      if (!groups.has(screen.name)) groups.set(screen.name, []);
      groups.get(screen.name).push({ run: run.id, ...screen });
    }
    runGroups.set(run.id, groups);
    if (!run.pr && ["main", "development"].includes(run.branch)) {
      const key = scope(run, run.branch);
      const candidates = bases.get(key) ?? [];
      candidates.push(run);
      bases.set(key, candidates);
    }
  }
  const sameCaptures = (a, b) =>
    a?.length === b.length &&
    b.every((screen, i) => a[i].poster === screen.poster && a[i].clip === screen.clip);
  const previous = new Map();
  const revisions = new Map();
  const history = list.map(({ screens: _screens, owned: _owned, ...meta }) => {
    const groups = runGroups.get(meta.id);
    const changedScreens = [];
    for (const [name, captures] of groups) {
      const key = JSON.stringify([meta.repository, meta.product, meta.surfaceType ?? "mobile", name]);
      if (!sameCaptures(previous.get(key), captures)) changedScreens.push(name);
      previous.set(key, captures);
      if (!chains.has(name)) chains.set(name, []);
      for (const capture of captures) chains.get(name).push(capture);
      if (meta.map === "screen-map.json") {
        if (!revisions.has(name)) revisions.set(name, []);
        revisions.get(name).push(meta.id);
      }
    }
    // Keep the all-runs overview independent of the number of capture files.
    // Rebuilding history backfills directed links for existing phone runs.
    if (meta.map === "screen-map.json") {
      const mapFile = path.join(runs, meta.id, meta.map);
      if (stat(mapFile)?.isFile()) {
        const map = read(mapFile);
        check(map.run.id === meta.id, "mismatched screen map");
        meta.transitions = map.transitions.map(({ fromScreenId, toScreenId }) => ({
          from: fromScreenId,
          to: toScreenId,
        }));
      }
    }
    if (!meta.pr) return { ...meta, changedScreens };
    const candidates = ["development", "main"].map(branch => bases.get(scope(meta, branch))
      ?.findLast(run => run.timestamp <= meta.timestamp)).filter(Boolean);
    const base = candidates.find(run => run.branch === meta.baseBranch)
      ?? candidates.sort((a, b) => b.timestamp.localeCompare(a.timestamp))[0];
    const review = {
      ...meta, pr: Number(meta.pr), headSha: meta.commit, headBranch: meta.branch,
      baselineRunId: base?.id ?? null,
    };
    if (!base) return { ...review, changedScreens };
    const before = runGroups.get(base.id);
    const addedScreens = [], modifiedScreens = [], unchangedScreens = [];
    for (const [name, captures] of groups) {
      const baseCaptures = before.get(name);
      if (!baseCaptures) addedScreens.push(name);
      else if (!sameCaptures(baseCaptures, captures)) modifiedScreens.push(name);
      else unchangedScreens.push(name);
    }
    const changes = [...modifiedScreens, ...addedScreens];
    // Unsafe labels stay in the authenticated UI. Public links use an opaque ID.
    const screenAliases = Object.fromEntries(changes.filter(name =>
      !/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*(?:\/[\p{L}\p{N}_-][\p{L}\p{N}_. -]*)*$/u.test(name)
      || /(?:gh[pousr]_|github_pat_|sk-|AKIA|Bearer |token|secret|password|[a-z0-9]{32,})/i.test(name)
    ).map(name => ["~" + createHash("sha256").update(name).digest("hex"), name]));
    return { ...review, addedScreens, modifiedScreens, unchangedScreens,
      changedScreens: changes, screenAliases };
  });
  const ordered = [...chains].sort(([, a], [, b]) =>
    (a[0].order ?? Number.MAX_SAFE_INTEGER) - (b[0].order ?? Number.MAX_SAFE_INTEGER));
  const link = path.join(runs, "current");
  check(
    !stat(link) || stat(link).isSymbolicLink(),
    "refusing to overwrite current",
  );
  const tmp = path.join(root, ".history-" + randomUUID());
  const pending = path.join(runs, ".current-" + randomUUID());
  const phoneIndex = tmp + ".v1";
  try {
    write(tmp, {
      schema: 1,
      current,
      currentBuildId: current,
      defaultBaselineBuildId: history.at(-1).baselineRunId ?? list.slice(0, -1).reverse()
        .find((run) => run.screens.some((screen) => screen.poster))?.id,
      runs: history,
      screenMap,
      screens: Object.fromEntries(ordered),
    });
    const phoneRuns = list.filter(r => r.map === "screen-map.json");
    write(phoneIndex, {
      runs: phoneRuns.map(r => ({
        ...(r.branch && { branch: r.branch }),
        ...(r.pr && { prNumber: Number(r.pr) }),
        runId: r.id, commitSha: r.commit, timestamp: r.timestamp,
        catalogPath: "runs/" + r.id + "/screen-map.json",
        ...(r.product && { product: r.product }),
      })),
      screenRevisions: Object.fromEntries(ordered
        .filter(([name]) => revisions.has(name))
        .map(([name]) => [name, revisions.get(name)])),
    });
    fs.symlinkSync(current, pending, "dir");
    // Windows cannot rename over a directory symlink. Keep the previous
    // pointer recoverable until the replacement succeeds under the store lock.
    if (process.platform === "win32" && stat(link)) {
      const previous = pending + ".previous";
      fs.renameSync(link, previous);
      try {
        fs.renameSync(pending, link);
      } catch (error) {
        fs.renameSync(previous, link);
        throw error;
      }
      fs.unlinkSync(previous);
    } else {
      fs.renameSync(pending, link);
    }
    fs.renameSync(tmp, path.join(root, "history.json"));
    fs.renameSync(phoneIndex, path.join(root, "history.v1.json"));
  } finally {
    for (const file of [tmp, pending, phoneIndex]) if (stat(file)) fs.unlinkSync(file);
  }
  return { current, count: list.length };
}
