import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  registry,
  canonicalCapture,
  resolveScreen,
} from "./screen-resolver.mjs";

test("the six flows form a connected map with unique identities and order", () => {
  const ids = new Set(registry.map((s) => s.id));
  const nodes = new Set();
  assert.equal(ids.size, registry.length);
  assert.deepEqual(
    [...new Set(registry.map((s) => s.flow))],
    [1, 2, 3, 4, 5, 6],
  );
  const reachable = new Set(["launch"]);
  for (const [i, screen] of registry.entries()) {
    assert.ok(screen.title && Number.isInteger(screen.order));
    assert.ok(screen.order > (registry[i - 1]?.order ?? 0));
    assert.ok(screen.flow >= (registry[i - 1]?.flow ?? 1));
    assert.ok(screen.route === null || screen.route.startsWith("/"));
    assert.ok(
      screen.parentIds.every(
        (parent) => ids.has(parent) && parent !== screen.id,
      ),
    );
    if (screen.parentIds.some((id) => reachable.has(id)))
      reachable.add(screen.id);
    for (const key of [screen.id, ...screen.aliases])
      assert.equal(resolveScreen(key)?.id, screen.id, key);
    for (const node of screen.figmaNodes ?? []) {
      assert.ok(!nodes.has(node));
      nodes.add(node);
      assert.equal(
        resolveScreen("figma__" + node + "__variant.png")?.id,
        screen.id,
      );
    }
  }
  assert.deepEqual(reachable, ids);
  const journey = [
    "onboarding",
    "child-home",
    "child-chat",
    "voice-mode",
    "stories",
    "melody-maker",
    "build-games",
    "explorer",
    "collections",
    "child-settings",
    "parent-pin",
    "parent-home",
    "paywall",
    "top-up",
    "usage-limits",
    "safety-center",
    "your-data",
  ];
  const order = journey.map((id) => resolveScreen(id).order);
  assert.deepEqual(
    order,
    [...order].sort((a, b) => a - b),
  );
});

const cases = {
  "Figma exports": {
    "child__195-11035__demo-home.png": "child-home",
    "child__40001972-10730__133.png": "stories",
    "child__40001975-11133__136.png": "story-reader",
    "child__40002537-12738__stories.png": "collections-stories",
    "parent__40001393-8273__lolo-conversation.png": "parent-conversation",
    "child__68-3145__lolo-conversation.png": "child-chat",
    "parent__40002718-14749__settings.png": "parent-settings",
    "onboarding__67-1669__step-age.png": "onboarding-age",
    "40000211:6325": "waiting-approval",
  },
  "evidence runs": {
    "02-parent-dashboard-before-child.png": "parent-home",
    "media/ROW-177-10306.png": "chat-style",
    "media/ATLAS-026.png": "sketchbook",
    "01-child-voice-picker.png": "choose-voice",
    "phone-dev-parent-paywall-plans-20261210T131711974528Z.png": "paywall",
    "016-parent-dashboard.png": "parent-home",
    "01-child-home-baseline.png": "child-home",
    "02-en-parent-dashboard.webp": "parent-home",
    "d6aa4a3d_melody_resume.png": "melody-maker",
    "008_after_collections_splash.png": "collections",
  },
  "iPhone batch 28": {
    "01_home.png": "child-home",
    "02_child_settings_clean.png": "child-settings",
    "03_child_usage.png": "child-usage",
    "04_chats_list.png": "child-chats",
    "05_child_chat.png": "child-chat",
    "05c_new_chat_pill.png": "child-chat",
    "06_report_sheet_v2.png": "report-sheet",
    "06c_report_sheet_thanks.png": "report-sheet",
    "07_radial_waveform.png": "chat-listen",
    "07c_listen_speaking.png": "chat-listen",
    "08_parent_pin.png": "parent-pin",
    "09b_parent_home.png": "parent-home",
  },
  "routes and other QA variants": {
    "G:\\tmp\\iphone-qa-batch29\\05_voice.png": "choose-voice",
    "09a_voice_t08.png": "voice-mode",
    "11a2_story_q1_selected.png": "stories",
    "12f_story_playing.png": "story-reader",
    "01_usage_limits_bottom.MP4": "usage-limits",
    "/(child)/(tabs)/settings": "child-settings",
    "/(parent)/settings": "parent-settings",
    "/(child)/story/abc?resume=1": "story-reader",
    "/(child)/game/new": "build-games",
    "/(child)/melody-maker/cover/42": "melody-cover",
  },
  "batch prefixes and duplicate suffixes": {
    "b10-01a-explorer-listening": "explorer",
    "b10-01b-explorer-reply": "explorer",
    "b08-01-explorer-fixed": "explorer",
    "14a_explorer": "explorer",
    "explorer-listening": "explorer",
    "explorer-mode": "explorer",
    "batch29-01a-explorer-listening": "explorer",
    "b10-02a-stories-pill-miss": "collections",
    "b10-02b-melodies-pill-miss": "collections",
    "b12-04-collections-pills": "collections",
    "b15-01a-col-active-pill-default": "collections",
    "sammlungen--2": "collections",
    "b12-04a-stories-scrolled-blur": "stories",
    "b07-08b-stories-blur-fade": "stories",
    "app-launch": "launch",
    "app-launch--2": "launch",
    "friends--2": "friends",
    "b10-05-abo-familie-plus-card": "subscription",
    "b09-01a-nutzungslimits-top": "usage-limits",
    "b08-05a-deine-daten-top": "your-data",
    "b12-03a-lang-switched-en": "language",
    "b13-06b-voice-mode-t1": "voice-mode",
  },
};
for (const [source, examples] of Object.entries(cases)) {
  test(source, () => {
    for (const [file, id] of Object.entries(examples))
      assert.equal(resolveScreen(file)?.id, id, file);
  });
}

test("unidentified media and other products retain their original identities", () => {
  for (const name of [
    "20261102T014922Z.png",
    "current",
    "homestead",
    "competitor-study/test/home.png",
    "phone-runs/wave19/competitor-kindergpt/08-settings.png",
    "child__999-999__home.png",
  ])
    assert.equal(resolveScreen(name), undefined, name);
  const other = { name: "home", poster: "p" };
  assert.equal(canonicalCapture(other, "org.example.other"), other);
  const capture = canonicalCapture(other);
  assert.equal(capture.sourceName, "home");
  assert.deepEqual(canonicalCapture(capture), capture);
});

test("rebuild merges old and new names, preserves variants and keeps phone revisions unique", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "resolver-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const [id, day] of [
    ["a-new", "03"],
    ["z-old", "01"],
    ["middle", "02"],
  ]) {
    const dir = path.join(root, "runs", id);
    fs.mkdirSync(dir, { recursive: true });
    const screens = [
      { name: "08_parent_pin", poster: "pin" },
      {
        name: day === "01" ? "child__195-11035__demo-home" : "01_home",
        poster: "home",
      },
      {
        name: "child-home-final",
        poster: "final",
        clip: day === "03" ? "new" : "old",
      },
      { name: "raw/unknown", poster: "unknown" },
    ];
    fs.writeFileSync(
      path.join(dir, "run.json"),
      JSON.stringify({
        schema: 1,
        id,
        timestamp: "2026-01-" + day + "T00:00:00.000Z",
        map: "screen-map.json",
        screens:
          day === "03" ? screens.map((s) => canonicalCapture(s)) : screens,
      }),
    );
  }
  const rebuild = () =>
    execFileSync(process.execPath, [
      fileURLToPath(new URL("./build-history.mjs", import.meta.url)),
      "--root",
      root,
    ]);
  const read = (file) =>
    JSON.parse(fs.readFileSync(path.join(root, file), "utf8"));
  const report = JSON.parse(
    execFileSync(process.execPath, [
      fileURLToPath(new URL("./build-history.mjs", import.meta.url)),
      "--root",
      root,
      "--unresolved",
    ]),
  );
  assert.deepEqual(
    report.unresolved.map((entry) => entry.name),
    Array(3).fill("raw/unknown"),
  );
  const history = read("history.json");
  assert.deepEqual(Object.keys(history.screens), [
    "child-home",
    "parent-pin",
    "raw/unknown",
  ]);
  assert.deepEqual(
    history.screens["child-home"].map((s) => s.run),
    ["z-old", "z-old", "middle", "middle", "a-new", "a-new"],
  );
  assert.equal(
    history.screens["child-home"][0].sourceName,
    "child__195-11035__demo-home",
  );
  assert.deepEqual(history.runs[1].changedScreens, []);
  assert.deepEqual(history.runs[2].changedScreens, ["child-home"]);
  assert.deepEqual(read("history.v1.json").screenRevisions["child-home"], [
    "z-old",
    "middle",
    "a-new",
  ]);
  assert.ok(
    history.screenMap.some(
      (s) => s.id === "parent-home" && s.parentIds.includes("parent-pin"),
    ),
  );
  assert.equal(read("runs/z-old/run.json").screens[0].name, "08_parent_pin");
  rebuild();
  assert.deepEqual(read("history.json"), history);
});
