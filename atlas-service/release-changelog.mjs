import { parseArgs } from "node:util";
import { join } from "node:path";
import { releaseMarkdown } from "../src/contracts/releases.mjs";
import { read } from "./store.mjs";

const { values } = parseArgs({
  options: {
    root: { type: "string" },
    before: { type: "string" },
    after: { type: "string" },
  },
});
const root = values.root ?? process.env.ATLAS_DATA;
if (!root) throw Error("Set ATLAS_DATA or pass --root");
process.stdout.write(
  releaseMarkdown(
    read(join(root, "history.json")),
    values.before,
    values.after,
  ),
);
