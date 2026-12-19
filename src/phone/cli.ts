#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { captureFlow, publish } from "./atlas-publisher.js";

const string = { type: "string" } as const;
const {
  values,
  positionals: [command],
} = parseArgs({
  allowPositionals: true,
  options: {
    app: string,
    flow: string,
    commit: string,
    root: string,
    output: string,
    id: string,
    wda: string,
    mjpeg: string,
    port: string,
    codec: string,
    help: { type: "boolean" },
  },
});
if (!command || values.help) {
  console.log(`phone-atlas run --commit APP_SHA [--app heylolo|FILE --flow collections --output DIR --root ATLAS --wda URL --mjpeg URL --codec libx264]
phone-atlas publish --output DIR --root ATLAS
phone-atlas forward [--port 9100]`);
} else if (command === "forward") {
  const port = Number(values.port ?? 9100);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Invalid port");
  execFileSync("ios", ["forward", String(port), "9100"], { stdio: "inherit" });
} else if (command === "publish" && values.root && values.output) {
  await publish(values.output, values.root);
} else if (command === "run" && values.commit) {
  const file =
    !values.app || values.app === "heylolo"
      ? new URL("../../phone-atlas/apps/heylolo.json", import.meta.url)
      : values.app;
  const id = values.id ?? "phone-" + Date.now();
  const output = values.output ?? ".explore/" + id;
  const map = await captureFlow({
    app: JSON.parse(await readFile(file, "utf8")),
    id,
    output,
    root: values.root,
    commit: values.commit,
    flow: values.flow ?? "collections",
    ...(values.wda && { wda: values.wda }),
    ...(values.mjpeg && { mjpeg: values.mjpeg }),
    ...(values.codec && { codec: values.codec }),
  });
  console.log(
    JSON.stringify({
      output,
      transitions: map.transitions.length,
      clips: map.screens.flatMap((s) => s.clips ?? []),
    }),
  );
} else throw Error("Invalid command or missing arguments. See phone-atlas --help");
