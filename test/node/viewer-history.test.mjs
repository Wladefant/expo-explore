import assert from "node:assert/strict";
import test from "node:test";
import { readHistory, readHistoryAliases, resolveCanonicalScreenId, groupsFor, revisionKeys, historyUrl, windowRange } from "../../viewer/src/hooks/history.ts";

const screen = { id:"home", name:"Welcome", changed:true, clips:[{url:"/sample.mp4"}] };
const run = { product:"Demo", branch:"release", pr:42, sha:"abc123", screens:[screen] };

test("history orders revisions, isolates apps and distinguishes reruns", () => {
  const rows = readHistory({ runs:[null, {...run,id:"late",date:"2026-03-02"}, {...run,id:"early",date:"2026-01-01"}, {...run,product:"Other"}] });
  const groups = groupsFor(rows,new URLSearchParams());
  assert.equal(groups.length,2);
  assert.deepEqual(revisionKeys(groups.find(group => group.length === 2)),["early","late"]);
  assert.deepEqual(readHistory({error:"unavailable"}),[]);
});

test("filters intersect on one revision and match exact PR numbers", () => {
  const rows = readHistory([run,{...run,pr:420},{...run,screens:[{id:"home"}]}]);
  const filter = query => groupsFor(rows,new URLSearchParams(query)).flat();
  assert.equal(filter("product=dem&branch=REL&pr=42&sha=ABC&q=welcome&media=motion").length,1);
  assert.equal(filter("q=home&media=changed").length,2);
  assert.equal(filter("pr=4").length,0);
});

test("history links preserve report location and encode screen names", () => {
  const url = historyUrl("https://example.org/?workspace=w&runB=old#/map",{view:"history",screen:"a/b & c",runB:"",t:"123"});
  assert.equal(url.searchParams.get("screen"),"a/b & c");
  assert.equal(url.searchParams.get("workspace"),"w");
  assert.equal(url.searchParams.has("runB"),false);
  assert.equal(url.hash,"#/map");
});

test("large filmstrips only mount the viewport and overscan", () => {
  assert.deepEqual(windowRange(1000,50000,500,100),[498,507]);
  assert.deepEqual(windowRange(3,0,500,100),[0,3]);
});

test("Atlas v2 history resolves batch-prefixed raw IDs to canonical multi-run revisions", () => {
  const atlasPayload = {
    schema: 1,
    runs: [
      { id: "run-1", timestamp: "2026-12-01T00:00:00.000Z", commit: "aaaa1111", branch: "main", changedScreens: ["explorer"] },
      { id: "run-2", timestamp: "2026-12-10T00:00:00.000Z", commit: "bbbb2222", branch: "main", changedScreens: ["explorer", "collections"] },
    ],
    screenMap: [
      { id: "explorer", title: "Explorer" },
      { id: "collections", title: "Collections" },
    ],
    screens: {
      explorer: [
        { run: "run-1", name: "explorer", sourceName: "14a_explorer", poster: "/blobs/sha256/1111.webp" },
        { run: "run-2", name: "explorer", sourceName: "b10-01a-explorer-listening", poster: "/blobs/sha256/2222.webp" },
      ],
      collections: [
        { run: "run-2", name: "collections", sourceName: "b10-02a-stories-pill-miss", poster: "/blobs/sha256/3333.webp" },
      ],
    },
    canonicalIdByRawId: {
      "explorer-mode": "explorer",
      "b10-01a-explorer-listening": "explorer",
      "b10-02a-stories-pill-miss": "collections",
    },
  };
  const rows = readHistory(atlasPayload);
  const aliases = readHistoryAliases(atlasPayload);
  assert.equal(rows.length, 3);
  assert.equal(resolveCanonicalScreenId("b10-01a-explorer-listening", aliases), "explorer");
  assert.equal(resolveCanonicalScreenId("batch99-04b-explorer-listening", aliases), "explorer");
  assert.equal(resolveCanonicalScreenId("b10-02a-stories-pill-miss", aliases), "collections");
  const explorerRevs = rows.filter(row => row.id === resolveCanonicalScreenId("b10-01a-explorer-listening", aliases));
  assert.equal(explorerRevs.length, 2);
  assert.equal(explorerRevs[0].name, "Explorer");
  assert.equal(explorerRevs[1].poster, "/blobs/sha256/2222.webp");
});

test("Atlas history carries audio cues to the motion player and ignores malformed samples", () => {
  const cue = { kind: "tts_first_audio", atMs: 180 };
  const rows = readHistory({ runs: [{ id: "capture" }], screens: {
    home: [{ run: "capture", clip: "/clip.mp4", peaks: [0, 1], markers: [cue, null] }],
    other: [{ run: "capture", clip: "/other.mp4", peaks: [2] }],
  } });
  assert.deepEqual(rows[0].motion, { peaks: [0, 1], markers: [cue] });
  assert.equal(rows[1].motion, undefined);
});
