import {
  releaseChanges,
  releaseMarkdown,
  mediaPath,
} from "../src/contracts/releases.mjs";

function element(tag, text = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

export function mountReleases(host, history, prefix = "") {
  if (!history.screens || history.runs.length < 2) {
    host.textContent =
      "Two published Atlas runs are needed to compare releases.";
    return;
  }
  const query = new URLSearchParams(location.search);
  const controls = element("div"),
    results = element("div");
  controls.style.cssText =
    "display:flex;gap:12px;flex-wrap:wrap;align-items:center;margin:16px 0";
  function picker(label, fallback) {
    const select = element("select");
    const field = element("label", label + " ");
    select.style.maxWidth = "70vw";
    for (const run of [...history.runs].reverse()) {
      select.add(
        new Option(
          [run.id, run.branch, run.timestamp].filter(Boolean).join(" · "),
          run.id,
        ),
      );
    }
    select.value = query.get(label.toLowerCase()) ?? "";
    if (!select.value) select.value = fallback;
    select.onchange = render;
    field.append(select);
    controls.append(field);
    return select;
  }
  const before = picker("Before", history.runs.at(-2).id);
  const after = picker("After", history.runs.at(-1).id);
  const download = element("button", "Export Markdown");
  download.onclick = () => {
    const link = element("a");
    const markdown = releaseMarkdown(
      history,
      before.value,
      after.value,
      prefix,
    );
    link.href = URL.createObjectURL(
      new Blob([markdown], { type: "text/markdown" }),
    );
    link.download = "release-changelog.md";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };
  controls.append(download);
  host.replaceChildren(controls, results);
  function render() {
    const changes = releaseChanges(history, before.value, after.value);
    results.replaceChildren(
      element(
        "p",
        changes.length
          ? changes.length + " screens with visual changes"
          : "No visual changes.",
      ),
    );
    for (const { name, status, left, right } of changes) {
      const row = element("div");
      row.style.cssText =
        "display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;max-width:850px";
      for (const [label, list] of [
        ["Before", left],
        ["After", right],
      ]) {
        const side = element("div", label);
        if (!list.length) side.append(element("p", "Absent"));
        for (const c of list) {
          const clip = mediaPath(c.clip),
            poster = mediaPath(c.poster);
          if (!clip && !poster) continue;
          const media = element(clip ? "video" : "img");
          media.style.cssText =
            "display:block;width:100%;max-height:55vh;object-fit:contain;margin:8px 0";
          if (clip) {
            media.controls = true;
            media.preload = "none";
            if (poster) media.poster = prefix + poster;
          } else {
            media.alt = name + " " + label;
            media.loading = "lazy";
          }
          media.src = prefix + (clip || poster);
          side.append(media);
        }
        row.append(side);
      }
      results.append(element("h2", status + " · " + name), row);
    }
  }
  render();
}
