import fs from "node:fs";
import path from "node:path";

import { check } from "./types.mjs";

export const read = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
export const inventory = (dir) => [...walk(dir)];
export function* walk(dir, prefix = "") {
  for (const name of fs.readdirSync(dir).sort()) {
    const file = path.join(dir, name),
      s = fs.lstatSync(file);
    if (s.isDirectory()) yield* walk(file, prefix + name + "/");
    else {
      check(s.isFile(), "unsafe input " + file);
      yield prefix + name;
    }
  }
}
