import { auditHistory, guardCaptures } from "./canonical-guard.mjs";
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

test("historical batch 7–15 keys preserve their sources across rebuilds", () => {
  const historical = {
    "parent-pin": [
      "b07-01-pin-initial-neutral",
      "b08-03w-pin-screen",
      "b10-03w-pin-screen",
    ],
    "parent-home": ["b12-02-parent-home"],
    "parent-settings": [
      "b07-03-parent-settings-top",
      "b08-04-parent-settings-top",
      "b09-00-ps-top",
      "b12-00b-ps-top",
      "b15-00b-ps-sha",
    ],
    "emergency-contacts": [
      "b07-04-ps-notfallkontakte-clean-header",
      "b10-04a-add-contact-form",
    ],
    "child-home": [
      "b07-07z-child-start-state",
      "b10-03y-child-home",
      "b13-03a-child-home-top",
      "b13-03b-child-home-scrolled",
      "b15-02a-home-mic-tap-result",
    ],
    "child-chats": ["b07-08a-chats-blur-fade"],
    stories: ["b07-08b-stories-blur-fade", "b12-04a-stories-scrolled-blur"],
    "child-chat": [
      "b07-10a-child-stream-dot",
      "b07-10b-child-settled-actions",
      "b13-06-chat-composer",
      "b13-06a-chat-voice-t1-transcribed",
    ],
    explorer: [
      "b08-01-explorer-fixed",
      "b10-01a-explorer-listening",
      "b10-01b-explorer-reply",
    ],
    "your-data": ["b08-05a-deine-daten-top", "b08-05b-deine-daten-scrolled"],
    subscription: [
      "b08-07a-abo-details-initial",
      "b08-07b-abo-details-loaded",
      "b08-07c-abo-details-scrolled",
      "b08-08-abo-plan-card-familie-plus",
      "b09-02a-abo-details",
      "b09-02c-abo-scrolled",
      "b09-02d-abo-plan-card",
      "b10-05-abo-familie-plus-card",
    ],
    "usage-limits": [
      "b09-01a-nutzungslimits-top",
      "b09-01b-nutzungslimits-scrolled",
      "b09-01c-nutzungslimits-bottom",
    ],
    "melody-maker": [
      "b12-04b-melodies-scrolled-blur",
      "b13-02a-melodies-scrolled-blur",
      "b13-02b-melodies-after-bg",
    ],
    "security-settings": [
      "b10-04b-security-change-pin",
      "b10-04b2-change-pin-screen",
    ],
    paywall: ["b12-01a-paywall-familie", "b12-01b-paywall-familie-plus"],
    "parent-menu": ["b12-02-parent-drawer"],
    "safety-center": [
      "b12-02a-safety-center-top",
      "b12-02b-safety-center-sos-card",
      "b12-02c-sos-safety-alerts",
    ],
    language: [
      "b12-03-lang-picker-de",
      "b12-03a-lang-switched-en",
      "b12-03b-lang-switched-de",
      "b13-01a-lang-en-sync-check",
      "b13-01b-lang-de-sync-check",
      "b15-03a-lang-en-sync",
      "b15-03b-lang-de-sync",
    ],
    collections: [
      "b10-02a-stories-pill-miss",
      "b10-02b-melodies-pill-miss",
      "b15-01c-col-skizzenbuch-bluelagoon",
      "b12-04-collections-pills",
      "b13-02-col-initial",
      "b15-01a-col-active-pill-default",
    ],
    "melody-player": [
      "b13-02c-melody-playing",
      "b13-02e-melody-playing-active",
      "b13-02d-melody-after-bg",
      "b13-02f-melody-after-bg-active",
    ],
    "child-settings": ["b13-05-child-settings"],
    "choose-voice": ["b13-05a-child-choose-voice"],
    "voice-mode": [
      "b07-02-parent-voice-ring-clearance",
      "b13-06b-voice-mode-entered",
      "b13-06b-voice-mode-t1",
      "b13-06c-voice-mode-after-bg",
      "b15-02b-voice-listening",
      "b15-02c-voice-t1-settled",
      "b15-02d-voice-t2-after-bg",
    ],
  };
  for (const [id, keys] of Object.entries(historical)) {
    for (const name of keys) {
      const result = canonicalCapture({ name, poster: "p" });
      assert.equal(result.name, id, name);
      assert.equal(result.sourceName, name);
      assert.deepEqual(canonicalCapture(result), result);
    }
  }
});

test("nested decorations retain numbered aliases and unknown names", () => {
  assert.equal(
    resolveScreen("batch29_run-4_step-2_14a_explorer-before-v2-fixed.png").id,
    "explorer",
  );
  assert.equal(
    resolveScreen("run3-variant-2-05-voice-after-clean").id,
    "choose-voice",
  );
  assert.equal(resolveScreen("14a_explorer").id, "explorer");
  assert.equal(resolveScreen("batch29-01a-explorerish-miss"), undefined);
  assert.equal(resolveScreen("b10-03z-b10p2b-start"), undefined);
});

test("guard suggests without guessing or logging private paths", () => {
  const warnings = [];
  const name = "private/b10-01a-explorr-fixed";
  const names = ["home", name, "competitors/a/home"];
  const options = { warn: (line) => warnings.push(line) };
  assert.deepEqual(guardCaptures(names, options), [
    { index: 1, name, suggestion: "explorer" },
  ]);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /explorer/);
  assert.doesNotMatch(warnings[0], /private/);
  assert.equal(canonicalCapture({ name }).name, name);
  assert.deepEqual(
    guardCaptures(names, { strict: true, product: "other" }),
    [],
  );
  assert.deepEqual(
    guardCaptures(names, { strict: true, repository: "other/app" }),
    [],
  );
});

test("history audit counts all revisions, including duplicate sources and ambiguous inputs", () => {
  const report = auditHistory({
    runs: [{ id: "qa" }],
    screens: {
      "child-home": [{ run: "qa", name: "child-home", sourceName: "home" }],
      old: [
        { run: "qa", name: "b10-01a-explorer-listening" },
        { run: "qa", name: "b10-01a-explorer-listening" },
      ],
      current: [{ run: "qa", name: "current" }],
    },
  });
  assert.deepEqual(report.all, { total: 4, previouslyMapped: 1, mapped: 3 });
  assert.deepEqual(report.labeled, {
    total: 3,
    previouslyMapped: 1,
    mapped: 3,
  });
  assert.equal(report.unresolved[0].name, "current");
});
