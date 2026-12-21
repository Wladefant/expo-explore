import { parseArgs } from "node:util";
import { join } from "node:path";
import { read } from "./store.mjs";

function summary({ runs }, pr) {
  if (!/^[1-9]\d*$/.test(pr)) throw new Error();
  const head = runs.findLast((run) => String(run.pr) === pr);
  if (!head) throw new Error();
  const url = "https://atlas.wladefant.de/?pr=" + pr;
  const lines = ["### [Atlas review · PR #" + pr + "](" + url + ")", ""];
  if (!head.baselineRunId)
    return lines.concat("Awaiting a development or main baseline.").join("\n");
  lines.push(
    head.modifiedScreens.length +
      " changed · " +
      head.addedScreens.length +
      " added · " +
      head.unchangedScreens.length +
      " unchanged",
    "",
  );
  // Only public screen identifiers belong in comments. Never serialize capture metadata.
  const added = new Set(head.addedScreens);
  const aliases = new Map(
    Object.entries(head.screenAliases).map(([key, name]) => [name, key]),
  );
  for (const [index, id] of head.changedScreens.entries()) {
    const alias = aliases.get(id);
    const label = alias ? "Screen " + (index + 1) : id;
    lines.push(
      "- [" +
        label +
        "](" +
        url +
        "&screen=" +
        encodeURIComponent(alias ?? id) +
        ") · " +
        (added.has(id) ? "Added" : "Changed"),
    );
  }
  return lines.join("\n");
}

try {
  const { values } = parseArgs({
    options: { root: { type: "string" }, pr: { type: "string" } },
  });
  console.log(summary(read(join(values.root, "history.json")), values.pr));
} catch {
  console.error(
    "Expected --root and --pr with indexed evidence and public screen IDs.",
  );
  process.exitCode = 1;
}
