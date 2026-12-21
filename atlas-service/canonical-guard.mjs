import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  registry,
  isCompetitor,
  normalizeKey,
  isHeyLoLo,
  resolveScreen,
} from "./screen-resolver.mjs";

// Suggestions are advisory only. Keep the edit-distance matrix to one row.
function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const previous = row[j];
      row[j] = Math.min(
        previous + 1,
        row[j - 1] + 1,
        diagonal + Number(a[i - 1] !== b[j - 1]),
      );
      diagonal = previous;
    }
  }
  return row[b.length];
}

function suggest(source) {
  const key = normalizeKey(
    source
      .split(/[\\/]/)
      .pop()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-"),
  ).slice(0, 128);
  let best = Infinity,
    suggestion;
  for (const { id, aliases } of registry) {
    for (const label of [id, ...aliases]) {
      if (label.startsWith("/") || Math.abs(key.length - label.length) >= best)
        continue;
      const score = distance(key, label);
      if (score < best) {
        best = score;
        suggestion = id;
      }
    }
  }
  return suggestion;
}

// Use input positions in logs. Original paths belong in the local report only.
export function guardCaptures(
  names,
  { product, repository, strict, warn = console.warn } = {},
) {
  const unmapped = [];
  if (!isHeyLoLo(product, repository)) return unmapped;
  for (const [index, name] of names.entries()) {
    if (resolveScreen(name) || isCompetitor(name)) continue;
    const suggestion = suggest(name);
    unmapped.push({ index, name, suggestion });
    warn(
      `Unmapped HeyLoLo capture #${index + 1}. Closest screen: ${suggestion}`,
    );
  }
  if (strict && unmapped.length)
    throw new Error(`${unmapped.length} unmapped HeyLoLo capture(s)`);
  return unmapped;
}

// A fixed, resolver-independent sample for comparing the same labeled
// captures across revisions. It is not a classification of the media.
const screenTokens = new Set(
  `home chat chats parent child settings avatar voice stories story melody
melodies explorer collections paywall subscription usage onboarding login
password pin sign launch language quiz sketchbook drawing badges vocabulary
safety friends game games studio theme notifications report abzeichen
nutzungslimits abo sammlungen wortschatz medien notfallkontakte lang composer
reply thread tts listen drawer wizard emergency dashboard pictures profile
consent scanner friend mood lyrics sound recording player cover attachment
companion support interests weather transcript security contacts german
flashcards lesson gallery canvas racer reader reset data library welcome
billing menu trial bedtime sketch account badge tracing keyboard history model
limits share comic coloring song picture image learn audio help`.split(/\s+/),
);

export function auditHistory(history) {
  const all = { total: 0, previouslyMapped: 0, mapped: 0 };
  const labeled = { ...all };
  const unresolved = [];
  for (const revisions of Object.values(history.screens)) {
    for (const { run, name, sourceName } of revisions) {
      const source = sourceName ?? name;
      const mapped = resolveScreen(source);
      const hasLabel = source
        .toLowerCase()
        .split(/[-_]/)
        .some(
          (token) =>
            screenTokens.has(token) || /^(chat|wizard)\d+$/.test(token),
        );
      for (const group of hasLabel ? [all, labeled] : [all]) {
        group.total++;
        if (sourceName != null) group.previouslyMapped++;
        if (mapped) group.mapped++;
      }
      if (!mapped)
        unresolved.push({ run, name: source, suggestion: suggest(source) });
    }
  }
  return { runs: history.runs.length, all, labeled, unresolved };
}

// Explicit local audit only. Redirect stdout to a private file.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({
    options: { history: { type: "string" }, strict: { type: "boolean" } },
  });
  if (!values.history) throw new Error("--history <history.json> required");
  const report = auditHistory(JSON.parse(readFileSync(values.history, "utf8")));
  console.log(JSON.stringify(report));
  if (values.strict && report.unresolved.length) process.exitCode = 1;
}
