import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createBuildWorkspaceFixture } from "./build-workspace-fixture.mjs";
import { startViewerServer } from "../../dist/map/viewer-server.js";

export const legacy = ["b10-01a-explorer-listening", "b10-02a-stories-pill-miss"];

export async function atlasWorkspace(t, count) {
  const fixture = await createBuildWorkspaceFixture();
  t.after(() => rm(fixture.root, {recursive:true, force:true}));
  for (const file of [join(fixture.currentRoot, "screen-map.json"), fixture.comparisonPath]) {
    const data = (await readFile(file, "utf8"))
      .replaceAll('"current-added"', JSON.stringify(legacy[0]))
      .replaceAll('"current-split-a"', JSON.stringify(legacy[1]))
      .replace("Fixture build-2.0.0", "HeyLoLo");
    await writeFile(file, data);
  }
  await writeFile(fixture.catalogPath, JSON.stringify({...fixture.catalog,name:"HeyLoLo"}));
  const atlasRoot = join(fixture.root, "atlas");
  await mkdir(join(atlasRoot,"blobs","sha256"), {recursive:true});
  const poster = "/blobs/sha256/" + "a".repeat(64) + ".webp";
  await writeFile(join(atlasRoot,poster), Buffer.from("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA","base64"));
  const runs = Array.from({length:count}, (_,i) => ({
    id:"run-" + i, timestamp:new Date(Date.UTC(2025,0,1+i)).toISOString(), commit:"a".repeat(40),
    ...(i % 2 ? {product:"ai.heylolo.app"} : {}),
  }));
  const captures = runs.map(run => ({run:run.id,poster}));
  await writeFile(join(atlasRoot,"history.json"), JSON.stringify({runs, screens:{
    explorer:captures, collections:captures.slice(1),
    stories:[captures[0], {...captures[0],sourceName:legacy[1]}],
  }}));
  await writeFile(join(atlasRoot,"history.v1.json"), '{"runs":[]}');
  const server = await startViewerServer({root:fixture.root,catalog:fixture.catalogPath,atlasRoot,port:0});
  t.after(() => server.close());
  return {server, runs, live:fixture.currentMap.run.id};
}
