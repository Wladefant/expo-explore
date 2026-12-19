import assert from "node:assert/strict";
import test from "node:test";
import { readHistory, groupsFor, revisionKeys, historyUrl, windowRange } from "../../viewer/src/hooks/history.ts";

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
