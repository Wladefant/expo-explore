function element(tag, text = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function picker(label, options, value, change) {
  const select = element("select");
  select.setAttribute("aria-label", label);
  for (const [id, text] of options) select.add(new Option(text, id));
  select.value = value;
  select.onchange = () => change(select.value);
  return select;
}

function capture(label, revision, prefix) {
  const figure = element("figure");
  figure.append(element("figcaption", label));
  if (!revision) {
    figure.append(element("p", "No baseline capture"));
    return figure;
  }
  const media = element(revision.clip ? "video" : "img");
  if (revision.clip) {
    media.muted = media.playsInline = true;
    media.preload = "metadata";
    media.poster = prefix + revision.poster;
  } else {
    media.alt = label;
    media.loading = "lazy";
  }
  media.src = prefix + (revision.clip || revision.poster);
  if (revision.surfaceType === "web") {
    const bar = element("div");
    bar.className = "browser";
    const size = revision.viewport;
    bar.append(element("span", revision.routeOrUrl),
      element("b", size ? size.width + "×" + size.height : ""));
    figure.append(bar);
  }
  figure.append(media);
  return figure;
}

// One elapsed-time clock for both clips. Shorter clips hold their final frame.
function transport(stage) {
  const videos = [...stage.querySelectorAll("video")];
  const controls = element("div");
  if (!videos.length) return controls;
  controls.className = "bar";
  const play = element("button", "Play");
  const slider = element("input");
  slider.type = "range";
  slider.setAttribute("aria-label", "Comparison time in seconds");
  slider.step = "0.01";
  slider.min = slider.max = slider.value = "0";
  const time = element("output", "0.00 s");
  let frame, start;
  function seek(t, playing = false) {
    slider.value = String(t);
    time.textContent = t.toFixed(2) + " s";
    for (const video of videos) {
      const target = Math.min(t, video.duration);
      if (
        video.readyState &&
        (!playing || Math.abs(video.currentTime - target) > 0.1)
      )
        video.currentTime = target;
    }
  }
  function stop() {
    for (const video of videos) video.pause();
    cancelAnimationFrame(frame);
    frame = undefined;
    play.textContent = "Play";
  }
  function tick(now) {
    if (!stage.isConnected) return stop();
    const t = Math.min(Number(slider.max), (now - start) / 1000);
    seek(t, true);
    if (t >= Number(slider.max)) stop();
    else frame = requestAnimationFrame(tick);
  }
  play.disabled = true;
  for (const video of videos) {
    video.onloadedmetadata = () => {
      slider.max = String(Math.max(Number(slider.max), video.duration));
      play.disabled = !videos.every((v) => v.readyState);
    };
    video.onerror = () => {
      stop();
      controls.append(element("span", "Motion unavailable"));
    };
  }
  play.onclick = () => {
    if (frame !== undefined) return stop();
    const offset = slider.value === slider.max ? 0 : slider.valueAsNumber;
    seek(offset);
    start = performance.now() - offset * 1000;
    for (const video of videos) {
      if (offset < video.duration) video.play().catch(stop);
    }
    play.textContent = "Pause";
    frame = requestAnimationFrame(tick);
  };
  slider.oninput = () => {
    stop();
    seek(slider.valueAsNumber);
  };
  controls.append(play, slider, time);
  return controls;
}

export function mountReview(host, history, prefix = "") {
  const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
  const style = element(
    "style",
    `
    :host {display:block; font:16px/1.5 system-ui; overflow-wrap:anywhere}
    .bar {display:flex; align-items:center; flex-wrap:wrap; gap:12px; margin:16px 0}
    select,button {font:inherit; max-width:100%; padding:6px 10px; border-radius:8px}
    a {color:inherit; text-underline-offset:4px}
    input {flex:1}
    .pair,.grid {display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:16px}
    .grid {grid-template-columns:repeat(auto-fill,minmax(min(100%,290px),1fr))}
    .browser {display:flex; align-items:center; gap:10px; padding:8px; border-radius:10px 10px 0 0; background:#8882; font-size:12px}
    .browser::before {content:"•••"; letter-spacing:2px}
    .browser span {flex:1; text-align:left; overflow:hidden; white-space:nowrap; text-overflow:ellipsis}
    figure {margin:0; text-align:center}
    img,video {width:100%; max-height:60vh; object-fit:contain; background:#090e16}
    figcaption {padding:8px}
  `,
  );
  const runs = [...history.runs].reverse();
  const titles = new Map(history.screenMap?.map((s) => [s.id, s.title]));
  function render() {
    const query = new URLSearchParams(location.search);
    const latestPr = runs.find((r) => r.pr)?.pr;
    const pr =
      query.get("pr") ||
      (query.get("view") === "pr" && !query.has("run") && latestPr
        ? String(latestPr)
        : "");
    const filtered = runs.filter((r) => !pr || (r.pr && String(r.pr) === pr));
    const run = filtered.find((r) => r.id === query.get("run")) ?? filtered[0];
    const bar = element("div");
    bar.className = "bar";
    root.replaceChildren(style, bar);
    const prs = new Set(runs.filter((r) => r.pr).map((r) => String(r.pr)));
    bar.append(
      picker(
        "Pull request",
        [["", "All runs"], ...Array.from(prs, (n) => [n, "PR #" + n])],
        pr,
        (value) =>
          navigate({
            pr: value,
            run: value ? "" : runs[0]?.id,
            screen: "",
            scope: "",
          }),
      ),
    );
    if (!run) return root.append(element("p", "No matching runs."));
    bar.append(
      picker(
        "Evidence run",
        filtered.map((r) => [
          r.id,
          [
            r.timestamp,
            r.branch,
            r.pr && "#" + r.pr,
            r.commit.slice(0, 8),
            r.id,
          ]
            .filter(Boolean)
            .join(" · "),
        ]),
        run.id,
        (id) => navigate({ run: id, screen: "", scope: "" }),
      ),
    );
    const screens = Object.entries(history.screens).flatMap(([name, chain]) => {
      const after = chain.find((r) => r.run === run.id);
      return after
        ? [
            {
              name,
              after,
              before: chain.find((r) => r.run === run.baselineRunId),
            },
          ]
        : [];
    });
    const changed = new Set(run.changedScreens);
    if (!run.pr) {
      const grid = element("div");
      grid.className = "grid";
      for (const [name, chain] of Object.entries(history.screens)) {
        const label = titles.get(name) ?? name;
        for (const rev of chain.filter((r) => r.run === run.id)) {
          const card = capture(
            label + (changed.has(name) ? " · Changed" : ""),
            rev,
            prefix,
          );
          const video = card.querySelector("video");
          if (video) video.controls = true;
          grid.append(card);
        }
      }
      root.append(
        element(
          "p",
          grid.children.length +
            " captures · " +
            changed.size +
            " screens new or changed",
        ),
        grid,
      );
      return;
    }
    const link = element("a", "PR #" + run.pr);
    link.href =
      "https://github.com/" +
      (run.repository || "Wladefant/heylolo-app") +
      "/pull/" +
      run.pr;
    bar.append(
      link,
      element("strong", run.prTitle),
      element(
        "span",
        [run.headBranch, run.commit.slice(0, 8)].filter(Boolean).join(" · "),
      ),
    );
    const base = runs.find((r) => r.id === run.baselineRunId);
    if (base) {
      root.append(
        element(
          "p",
          run.modifiedScreens.length +
            " changed · " +
            run.addedScreens.length +
            " added · " +
            run.unchangedScreens.length +
            " unchanged",
        ),
      );
    } else
      root.append(
        element("p", "No eligible baseline. Showing head captures only."),
      );
    const controls = element("div");
    controls.className = "bar";
    root.append(controls);
    const key = query.get("screen");
    const id = Object.hasOwn(run.screenAliases ?? {}, key)
      ? run.screenAliases[key]
      : key;
    const only =
      base && query.get("scope") !== "all" && (!id || changed.has(id));
    if (base)
      controls.append(
        picker(
          "Screen filter",
          [
            ["changed", "Changed Only"],
            ["all", "All Screens"],
          ],
          only ? "changed" : "all",
          (scope) => navigate({ scope, screen: "" }),
        ),
      );
    const visible = screens.filter((s) => !only || changed.has(s.name));
    if (!visible.length)
      return root.append(
        element("p", "No changes. Choose All Screens to inspect captures."),
      );
    const added = new Set(run.addedScreens);
    controls.append(
      picker(
        "Screen",
        visible.map(({ name }) => [
          name,
          (titles.get(name) ?? name) +
            " · " +
            (!base
              ? "Head"
              : added.has(name)
                ? "Added"
                : changed.has(name)
                  ? "Changed"
                  : "Unchanged"),
        ]),
        id || visible[0].name,
        (screen) => navigate({ screen, scope: only ? "changed" : "all" }),
      ),
    );
    const selected = id ? visible.find((s) => s.name === id) : visible[0];
    if (!selected)
      return root.append(element("p", "Screen unavailable in this run."));
    const stage = element("div");
    stage.className = "pair";
    stage.append(
      capture(
        "Before · " +
          (base
            ? base.branch + " · " + base.commit.slice(0, 8)
            : "Unavailable"),
        selected.before,
        prefix,
      ),
      capture(
        "After · PR #" + run.pr + " · " + run.commit.slice(0, 8),
        selected.after,
        prefix,
      ),
    );
    root.append(stage, transport(stage));
  }
  function navigate(patch) {
    const url = new URL(location.href);
    if (prefix && !url.searchParams.has("view"))
      url.searchParams.set("view", "pr");
    for (const [key, value] of Object.entries(patch)) {
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
    }
    window.history.pushState(window.history.state, "", url);
    render();
  }
  render();
  window.addEventListener("popstate", render);
  return () => {
    window.removeEventListener("popstate", render);
    root.replaceChildren();
  };
}
