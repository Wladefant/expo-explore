import { topology } from "./topology.mjs";

const $ = (selector) => document.querySelector(selector);
const stage = $("main"),
  world = $("#world"),
  picker = $("select"),
  status = $("[role=status]");
const mini = $("canvas"),
  ctx = mini.getContext("2d");
const dialog = $("dialog"),
  strip = $("#strip"),
  compare = $("#compare");
function element(tag, text) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}
async function json(url) {
  const response = await fetch(url);
  if (!response.ok) throw Error(url);
  return response.json();
}

// A v1 index contains membership only. Resolve its references through the
// validated map inventory and immutable blob URLs, never arbitrary file paths.
function captures(map) {
  const observations = new Map(map.observations.map((o) => [o.id, o]));
  const artifacts = new Map(map.artifacts.map((a) => [a.id, a]));
  const url = (a, ext) =>
    /^[a-f0-9]{64}$/.test(a?.sha256) ? "/blobs/sha256/" + a.sha256 + ext : "";
  return map.screens.map((s) => {
    const obs = observations.get(s.observationIds.at(-1));
    const clip = s.clips?.at(-1);
    return {
      name: s.id,
      title: s.title,
      route: s.route,
      poster: url(artifacts.get(obs?.screenshotArtifactId), ".webp"),
      preview: url(artifacts.get(clip?.previewArtifactId), ".webp"),
      strip: url(artifacts.get(clip?.stripArtifactId), ".webp"),
      peaks: clip?.peaks,
      markers: clip?.markers,
      clip:
        clip &&
        url(
          map.artifacts.find((a) => a.path === clip.src),
          ".mp4",
        ),
    };
  });
}
const chains = new Map(),
  connections = [],
  runs = new Map();
async function load() {
  const history = await json("/history.json").catch(() =>
    json("/history.v1.json"),
  );
  const ordered = history.runs
    .slice()
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  for (const run of ordered) {
    const id = run.id ?? run.runId;
    runs.set(id, run);
    for (const edge of run.transitions ?? [])
      connections.push({ ...edge, run: id });
    picker.add(
      new Option(
        [
          run.timestamp,
          run.branch,
          run.pr && "#" + run.pr,
          (run.commit ?? run.commitSha)?.slice(0, 8),
          id,
        ]
          .filter(Boolean)
          .join(" · "),
        id,
      ),
      1,
    );
  }
  for (const [name, chain] of Object.entries(history.screens ?? {})) {
    chains.set(
      name,
      chain
        .filter((r) => runs.has(r.run))
        .sort(
          (a, b) =>
            Date.parse(runs.get(a.run).timestamp) -
            Date.parse(runs.get(b.run).timestamp),
        ),
    );
  }
  const pending = [...runs].filter(
    ([, r]) => !r.transitions && (r.map || r.catalogPath),
  );
  async function worker() {
    while (pending.length) {
      const [id, run] = pending.shift();
      const path = run.catalogPath ?? "runs/" + id + "/screen-map.json";
      if (!/^(?:runs\/[a-zA-Z0-9_-]+\/)?screen-map\.json$/.test(path)) continue;
      const map = await json("/" + path).catch(() => null);
      if (!map || map.run.id !== id) continue;
      for (const t of map.transitions ?? [])
        connections.push({ run: id, from: t.fromScreenId, to: t.toScreenId });
      if (!history.screens)
        for (const rev of captures(map)) {
          const chain = chains.get(rev.name) ?? [];
          chain.push({ ...rev, run: id });
          chains.set(rev.name, chain);
        }
    }
  }
  if (chains.size && pending.length) render();
  await Promise.all(Array.from({ length: 4 }, worker));
  for (const chain of chains.values())
    chain.sort(
      (a, b) =>
        Date.parse(runs.get(a.run).timestamp) -
        Date.parse(runs.get(b.run).timestamp),
    );
  render();
}

function inspect(name, chain, current) {
  $("h2").textContent = name;
  strip.replaceChildren();
  function select(index) {
    compare.replaceChildren();
    for (const [i, button] of [...strip.children].entries())
      button.setAttribute("aria-pressed", String(i === index));
    for (const i of [index - 1, index]) {
      const row = chain[i];
      if (!row) continue;
      const fig = element("figure"),
        media = element(row.clip ? "video" : "img");
      if (row.clip)
        Object.assign(media, {
          controls: true,
          playsInline: true,
          poster: row.poster,
          preload: "metadata",
        });
      else media.alt = name;
      media.src = row.clip || row.poster;
      fig.append(
        element(
          "figcaption",
          (i < index ? "Before · " : index ? "After · " : "Capture · ") +
            row.run,
        ),
        media,
      );
      if (row.clip && row.peaks?.length) {
        const wave = element("canvas");
        wave.width = row.peaks.length;
        wave.height = 48;
        wave.style.cssText = "width:100%;height:40px;cursor:ew-resize";
        wave.setAttribute("aria-label", "Audio waveform");
        const pen = wave.getContext("2d");
        function draw() {
          pen.clearRect(0, 0, wave.width, wave.height);
          pen.fillStyle = "#389ba8";
          row.peaks.forEach((v, j) => pen.fillRect(j, 24 - v * 24, 1, Math.max(1, v * 48)));
          pen.fillStyle = "#e34444";
          pen.fillRect(wave.width * media.currentTime / media.duration, 0, 2, 48);
        }
        draw();
        media.ontimeupdate = draw;
        wave.onclick = event => {
          if (Number.isFinite(media.duration)) media.currentTime = media.duration * event.offsetX / wave.clientWidth;
        };
        fig.append(wave);
      }
      for (const marker of row.markers ?? []) {
        const cue = element("button", marker.kind.replaceAll("_", " ") + " · " + marker.atMs + " ms");
        cue.onclick = () => { media.currentTime = marker.atMs / 1000; };
        fig.append(cue);
      }
      if (row.strip) {
        const sheet = element("img");
        sheet.src = row.strip;
        sheet.alt = "Eight motion keyframes";
        sheet.style.cssText = "width:100%;height:auto";
        fig.append(sheet);
      }
      compare.append(fig);
    }
  }
  for (const [i, row] of chain.entries()) {
    const button = element("button"),
      img = element("img");
    Object.assign(img, { loading: "lazy", src: row.poster, alt: "" });
    button.append(
      img,
      runs.get(row.run).timestamp.slice(0, 10) + " · " + row.run,
    );
    button.onclick = () => select(i);
    strip.append(button);
  }
  select(chain.indexOf(current));
  dialog.showModal();
  strip
    .querySelector('[aria-pressed="true"]')
    .scrollIntoView({ block: "nearest", inline: "nearest" });
}
$("#close").onclick = () => dialog.close();
dialog.onclose = () => compare.replaceChildren();

let x = 0,
  y = 0,
  z = 1,
  w = 1,
  h = 1,
  scale = 1,
  positions = new Map();
function paint() {
  world.style.transform = "translate(" + x + "px," + y + "px) scale(" + z + ")";
  scale = Math.min(mini.width / w, mini.height / h);
  ctx.clearRect(0, 0, mini.width, mini.height);
  ctx.fillStyle = "#86b2de";
  for (const p of positions.values())
    ctx.fillRect(p.x * scale, p.y * scale, 160 * scale, 316 * scale);
  ctx.strokeStyle = "#65dfcb";
  ctx.lineWidth = 3;
  ctx.strokeRect(
    (-x / z) * scale,
    (-y / z) * scale,
    (stage.clientWidth / z) * scale,
    (stage.clientHeight / z) * scale,
  );
}
function center(cx, cy) {
  x = stage.clientWidth / 2 - cx * z;
  y = stage.clientHeight / 2 - cy * z;
  paint();
}
function fit() {
  z = Math.min(stage.clientWidth / w, stage.clientHeight / h, 1.3) * 0.94;
  center(w / 2, h / 2);
}
function zoom(factor, cx = stage.clientWidth / 2, cy = stage.clientHeight / 2) {
  const next = Math.min(
    4,
    Math.max(
      Math.min(0.05, stage.clientWidth / w, stage.clientHeight / h),
      z * factor,
    ),
  );
  x = cx - ((cx - x) * next) / z;
  y = cy - ((cy - y) * next) / z;
  z = next;
  paint();
}
$("#fit").onclick = fit;
$("#in").onclick = () => zoom(1.3);
$("#out").onclick = () => zoom(1 / 1.3);
stage.onwheel = (e) => {
  e.preventDefault();
  const rect = stage.getBoundingClientRect();
  zoom(
    Math.exp(-e.deltaY * 0.0015),
    e.clientX - rect.left,
    e.clientY - rect.top,
  );
};
mini.onclick = (e) =>
  center(
    (e.offsetX * mini.width) / mini.clientWidth / scale,
    (e.offsetY * mini.height) / mini.clientHeight / scale,
  );
let drag;
stage.onpointerdown = (e) => {
  if (e.target !== mini && e.button === 0)
    drag = { id: e.pointerId, x: e.clientX - x, y: e.clientY - y };
};
stage.onpointermove = (e) => {
  if (drag?.id !== e.pointerId) return;
  if (
    !stage.hasPointerCapture(e.pointerId) &&
    Math.hypot(e.clientX - drag.x - x, e.clientY - drag.y - y) < 4
  )
    return;
  stage.setPointerCapture(e.pointerId);
  x = e.clientX - drag.x;
  y = e.clientY - drag.y;
  paint();
};
stage.onpointerup = stage.onpointercancel = () => {
  drag = undefined;
};
window.addEventListener("resize", fit);
const search = $("input");
$("form").onsubmit = (e) => {
  e.preventDefault();
  const key = search.value.toLowerCase();
  const id = [...positions.keys()].find((id) => positions.get(id).button.title.toLowerCase().includes(key));
  if (!id) {
    status.textContent = "No matching screen";
    return;
  }
  const p = positions.get(id);
  z = Math.min(1.6, stage.clientHeight / 390);
  center(p.x + 80, p.y + 158);
  p.button.focus({ preventScroll: true });
  status.textContent = id;
};
function render() {
  const screens = [];
  for (const [id, chain] of chains) {
    const current = picker.value
      ? chain.find((r) => r.run === picker.value)
      : chain.at(-1);
    if (current) screens.push({ id, title:current.title, route:current.route, current, chain });
  }
  const graph = topology(
    screens,
    connections.filter((t) => !picker.value || t.run === picker.value),
    160,
    316,
  );
  positions = graph.positions;
  world.innerHTML =
    '<svg><defs><marker id="arrow" orient="auto" markerWidth="7" markerHeight="7" refX="6" refY="3"><path d="M0 0L6 3L0 6Z" fill="#9abfe6"/></marker></defs></svg>';
  $("#names").replaceChildren();
  w = h = 1;
  for (const { id, chain, current } of screens) {
    const p = positions.get(id);
    p.x += 36;
    p.y += 72;
    if (p.first) {
      const title = element("strong", p.label);
      title.style.left = p.x + "px";
      title.style.top = p.y - 49 + "px";
      world.append(title);
      w = Math.max(w, p.x + title.offsetWidth + 36);
    }
    const button = element("button"),
      img = element("img");
    button.className = "node";
    button.style.left = p.x + "px";
    button.style.top = p.y + "px";
    button.title = [current.title, current.route, id].filter(Boolean).join(" · ");
    Object.assign(img, {
      src: current.poster,
      alt: "",
      loading: "lazy",
      draggable: false,
    });
    if (current.preview) {
      button.onmouseenter = () => {
        if (!matchMedia("(prefers-reduced-motion: reduce)").matches) img.src = current.preview;
      };
      button.onmouseleave = () => { img.src = current.poster; };
    }
    const changed = runs.get(current.run).changedScreens?.includes(id);
    button.append(img, (current.clip ? "▶ " : "") + (current.title || id) + (changed ? " · Changed" : ""));
    button.onclick = () => inspect(id, chain, current);
    p.button = button;
    world.append(button);
    $("#names").append(new Option(id, id));
    w = Math.max(w, p.x + 210);
    h = Math.max(h, p.y + 350);
  }
  for (const { from, to, inferred } of graph.edges) {
    const a = positions.get(from),
      b = positions.get(to);
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    const start = a.x + 160,
      end = b.x,
      ay = a.y + 158,
      by = b.y + 158;
    const d =
      ay === by && end - start === 128
        ? "H" + end
        : "h28 V" + (b.y - 18) + " H" + (end - 22) + " V" + by + " H" + end;
    path.setAttribute("d", "M" + start + " " + ay + " " + d);
    path.setAttribute("stroke", "#9abfe6");
    path.setAttribute("stroke-width", "3");
    path.setAttribute("fill", "none");
    path.setAttribute("marker-end", "url(#arrow)");
    if (inferred) path.setAttribute("stroke-dasharray", "7 5");
    $("svg").append(path);
  }
  status.textContent = screens.length
    ? screens.length + " screens · " + graph.edges.length + " routes"
    : "No captures available for this run";
  fit();
}
picker.onchange = render;
load().catch(() => {
  status.textContent = "History unavailable. Reload to try again.";
});
