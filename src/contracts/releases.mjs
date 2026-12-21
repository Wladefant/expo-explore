// Pure projection shared by both viewers and the Markdown CLI.
export function releaseChanges(history, before, after) {
  if (
    !before ||
    !after ||
    ![before, after].every((id) => history.runs.some((run) => run.id === id))
  )
    throw Error("Select two known Atlas run IDs");
  const changes = [];
  for (const [name, chain] of Object.entries(history.screens)) {
    const captures = (id) => chain.filter((c) => c.run === id);
    const left = captures(before),
      right = captures(after);
    const signature = (list) =>
      list.map((c) => JSON.stringify([c.poster, c.clip])).sort();
    if (JSON.stringify(signature(left)) === JSON.stringify(signature(right)))
      continue;
    const status = !left.length
      ? "Added"
      : !right.length
        ? "Removed"
        : "Visually Changed";
    changes.push({ name, status, left, right });
  }
  return changes;
}

export function mediaPath(url) {
  return typeof url === "string" &&
    /^\/blobs\/sha256\/[a-f0-9]{64}\.(webp|mp4)$/.test(url)
    ? url
    : "";
}

export function releaseMarkdown(history, before, after, prefix = "") {
  const clean = (text) =>
    text.replace(/[\r\n]/g, " ").replace(/[\\`*_{}[\]()<>#!|~]/g, "\\$&");
  const lines = ["# " + clean(before) + " → " + clean(after), ""];
  const changes = releaseChanges(history, before, after);
  if (!changes.length) lines.push("No visual changes.", "");
  for (const { name, status, left, right } of changes) {
    lines.push("## " + status + " · " + clean(name), "");
    for (const [label, list] of [
      ["Before", left],
      ["After", right],
    ]) {
      for (const c of list) {
        if (mediaPath(c.poster))
          lines.push("![" + label + "](" + prefix + c.poster + ")", "");
        if (mediaPath(c.clip))
          lines.push("[" + label + " clip](" + prefix + c.clip + ")", "");
      }
    }
  }
  return lines.join("\n");
}
