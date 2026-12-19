import fs from "node:fs";
import path from "node:path";
import { check, run, records, publish, stat } from "./store.mjs";

// A blob can disappear only when all links apart from its store entry
// belong to the selected runs. External links conservatively pin it.
function countLinks(dir, counts, owned, prefix = "") {
  for (const name of fs.readdirSync(dir)) {
    const file = path.join(dir, name);
    const s = fs.lstatSync(file, { bigint: true });
    if (s.isDirectory()) countLinks(file, counts, owned, prefix + name + "/");
    else {
      check(owned.delete(prefix + name), "unexpected file " + file);
      check(s.isFile(), "unexpected symlink " + file);
      counts.set(s.ino, (counts.get(s.ino) ?? 0n) + 1n);
    }
  }
}
await run(
  {
    keep: { type: "string", default: "30" },
    "dry-run": { type: "boolean" },
    apply: { type: "boolean" },
  },
  (store, v) => {
    const keep = Number(v.keep);
    check(
      Number.isSafeInteger(keep) && keep > 0 && !(v.apply && v["dry-run"]),
      "invalid retention options",
    );
    const list = records(store);
    const link = path.join(store.runs, "current");
    check(
      list.length &&
        stat(link)?.isSymbolicLink() &&
        fs.readlinkSync(link) === list.at(-1).id,
      "rebuild history first",
    );
    const drop = list.slice(0, -keep);
    const counts = new Map();
    for (const r of drop) {
      const owned = new Set([...r.owned, "run.json"]);
      countLinks(path.join(store.runs, r.id), counts, owned);
      check(!owned.size, "incomplete run " + r.id);
    }
    const garbage = [];
    let mediaBytes = 0;
    for (const name of fs.readdirSync(store.blobs)) {
      if (!/^[a-f0-9]{64}\.(bin|webp|mp4)$/.test(name)) continue;
      const file = path.join(store.blobs, name);
      const s = fs.lstatSync(file, { bigint: true });
      check(s.isFile(), "unsafe blob");
      if (s.nlink === 1n + (counts.get(s.ino) ?? 0n)) {
        garbage.push(file);
        mediaBytes += Number(s.size);
      }
    }
    if (v.apply) {
      publish(store, list.slice(-keep));
      for (const r of drop)
        fs.rmSync(path.join(store.runs, r.id), { recursive: true });
      for (const file of garbage)
        if (stat(file)?.nlink === 1) fs.unlinkSync(file);
    }
    return {
      dryRun: !v.apply,
      remove: drop.map((r) => r.id),
      blobs: garbage.length,
      estimatedBytes: mediaBytes,
    };
  },
);
