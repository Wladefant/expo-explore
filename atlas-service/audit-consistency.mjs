import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  canonicalCapture,
  resolveScreen,
  usesRegistry,
} from "./screen-resolver.mjs";
import { digest, read, stat, valid } from "./store.mjs";

export async function audit(root) {
  const issues = [];
  const report = (code, subject) => issues.push({ code, subject });
  const file = (...parts) => path.join(root, ...parts);
  function json(name) {
    try {
      if (stat(file(name))?.isFile()) return read(file(name));
    } catch {
      /* report and continue through the remaining store */
    }
    report("invalid-file", name);
    return {};
  }
  function entries(name) {
    if (stat(file(name))?.isDirectory()) return fs.readdirSync(file(name));
    report("missing-directory", name);
    return [];
  }
  const history = json("history.json") ?? {};
  const phone = json("history.v1.json") ?? {};
  const runs = [],
    expected = new Map(),
    revisions = new Map(),
    media = new Set();
  function inspectMedia(capture, id) {
    if (!capture.poster) report("missing-poster", id);
    for (const url of [capture.poster, capture.clip].filter(Boolean)) {
      if (
        typeof url !== "string" ||
        !/^\/blobs\/sha256\/[a-f0-9]{64}\.(webp|mp4)$/.test(url)
      )
        report("invalid-blob", id);
      else media.add(path.basename(url));
    }
  }
  for (const id of entries("runs")) {
    if (id === "current" || id.startsWith(".")) continue;
    if (!valid(id) || !stat(file("runs", id))?.isDirectory()) {
      report("invalid-run", id);
      continue;
    }
    const run = json("runs/" + id + "/run.json");
    if (run?.id !== id || !Array.isArray(run.screens) || !run.screens.length) {
      report("invalid-run", id);
      continue;
    }
    if (
      !Number.isFinite(Date.parse(run.timestamp)) ||
      new Date(run.timestamp).toISOString() !== run.timestamp
    )
      report("invalid-timestamp", id);
    if (run.map === "screen-map.json") {
      const map = json("runs/" + id + "/screen-map.json");
      if (map?.run?.id !== id || map.run.createdAt !== run.timestamp)
        report("stale-map", id);
      const ids = new Set(run.screens.map((s) => s?.sourceName ?? s?.name));
      if (!Array.isArray(map?.screens)) report("invalid-map", id);
      else {
        for (const screen of map.screens) {
          if (!ids.delete(screen?.id))
            report("isolated-screen", id + "/" + screen?.id);
        }
        for (const missing of ids)
          report("isolated-screen", id + "/" + missing);
      }
    }
    runs.push(run);
  }
  runs.sort(
    (a, b) =>
      String(a.timestamp).localeCompare(String(b.timestamp)) ||
      Buffer.compare(Buffer.from(a.id), Buffer.from(b.id)),
  );
  for (const run of runs) {
    const seen = new Set();
    const scoped = usesRegistry(run.product, run.repository);
    for (const capture of run.screens) {
      if (
        typeof capture?.name !== "string" ||
        typeof (capture.sourceName ?? capture.name) !== "string"
      ) {
        report("invalid-screen", run.id);
        continue;
      }
      const { name, sourceName } = canonicalCapture(
        capture,
        run.product,
        run.repository,
      );
      const key = run.id + "/" + (sourceName ?? name);
      if (capture.sourceName && capture.name !== name)
        report("split-or-stale-screen", key);
      if (scoped && !resolveScreen(sourceName ?? name))
        report("unmapped-screen", key);
      if (seen.has(key)) report("duplicate-screen", key);
      seen.add(key);
      inspectMedia(capture, key);
      if (!expected.has(name)) expected.set(name, []);
      expected.get(name).push([run.id, capture.poster, capture.clip]);
      if (run.map === "screen-map.json") {
        if (!revisions.has(name)) revisions.set(name, new Set());
        revisions.get(name).add(run.id);
      }
    }
  }
  const current = runs.at(-1)?.id;
  const link = file("runs", "current");
  if (
    !current ||
    !stat(link)?.isSymbolicLink() ||
    fs.realpathSync(file("runs", current)) !==
      path.resolve(fs.realpathSync(file("runs")), fs.readlinkSync(link))
  )
    report("broken-current", "runs/current");
  if (
    history.current !== current ||
    (history.currentBuildId && history.currentBuildId !== current)
  )
    report("stale-current", "history.json");
  function checkOrder(index, list, field, label) {
    if (
      !Array.isArray(index) ||
      index.length !== list.length ||
      list.some(
        (r, i) =>
          index[i]?.[field] !== r.id || index[i]?.timestamp !== r.timestamp,
      )
    )
      report("stale-or-unordered-runs", label);
  }
  checkOrder(history.runs, runs, "id", "history.json");
  checkOrder(
    phone.runs,
    runs.filter((r) => r.map === "screen-map.json"),
    "runId",
    "history.v1.json",
  );
  const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const name of new Set([
    ...expected.keys(),
    ...Object.keys(history.screens ?? {}),
  ])) {
    const chain = history.screens?.[name];
    const actual = Array.isArray(chain)
      ? chain.map((c) => {
          if (c) inspectMedia(c, name);
          return [c?.run, c?.poster, c?.clip];
        })
      : [];
    if (!expected.has(name)) report("isolated-screen", name);
    if (!equal(actual, expected.get(name)))
      report("split-or-stale-screen", name);
  }
  for (const name of new Set([
    ...revisions.keys(),
    ...Object.keys(phone.screenRevisions ?? {}),
  ])) {
    if (
      !revisions.has(name) ||
      !equal(phone.screenRevisions?.[name], [...revisions.get(name)])
    )
      report("stale-revisions", name);
  }
  const blobs = entries("blobs/sha256");
  for (const name of new Set([...blobs, ...media])) {
    const target = file("blobs/sha256", name);
    if (!stat(target)?.isFile()) report("missing-blob", name);
    else if (
      !/^[a-f0-9]{64}\.(webp|mp4|bin)$/.test(name) ||
      (await digest(target).catch(() => undefined)) !== name.slice(0, 64)
    )
      report("corrupt-blob", name);
  }
  return {
    runs: runs.length,
    screens: expected.size,
    blobs: blobs.length,
    issues,
  };
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      root: { type: "string" },
      strict: { type: "boolean" },
      json: { type: "boolean" },
    },
  });
  const root = values.root ?? process.env.ATLAS_DATA;
  if (!root) throw Error("Set ATLAS_DATA or pass --root");
  const result = await audit(path.resolve(root));
  console.log(JSON.stringify(result));
  if (!values.json)
    console.error(
      result.runs +
        " runs, " +
        result.screens +
        " screens, " +
        result.blobs +
        " blobs, " +
        result.issues.length +
        " issues",
    );
  if (values.strict && result.issues.length) process.exitCode = 1;
}
