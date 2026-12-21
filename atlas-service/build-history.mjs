import { publish, records, run } from "./store.mjs";
import { canonicalCapture } from "./screen-resolver.mjs";

// Keep private source paths out of normal logs. Request them locally to audit
// remaining gaps after a backfill or a registry revision.
await run({ unresolved: { type: "boolean" } }, (store, options) => {
  const list = records(store);
  const result = publish(store, list);
  if (!options.unresolved) return result;
  const unresolved = [];
  for (const { id, product, repository, screens } of list) {
    for (const capture of screens) {
      if ((!capture.surfaceType || capture.surfaceType === "mobile") && !canonicalCapture(capture, product, repository).sourceName)
        unresolved.push({ run: id, name: capture.name });
    }
  }
  return { ...result, unresolved };
});
