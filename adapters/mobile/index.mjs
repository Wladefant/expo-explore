import { inventory, read } from "../files.mjs";
import fs from "node:fs";
import path from "node:path";
import { canonicalCapture } from "./resolver.mjs";
import { check, viewport } from "../types.mjs";

// Do not infer points or scale from an unlabelled bitmap.
export function mobileEnvironment(environment = {}) {
  const {
    deviceModel,
    platform,
    osVersion,
    controller,
    source,
    safeArea,
    statusBarHeight,
    fontScale,
  } = environment;
  const size = environment.viewport && viewport(environment.viewport);
  if (size && safeArea) {
    const { top = 0, bottom = 0, left = 0, right = 0 } = safeArea;
    check(
      [top, bottom, left, right].every((n) => Number.isFinite(n) && n >= 0) &&
        top + bottom < size.height &&
        left + right < size.width,
      "invalid safe area",
    );
  }
  if (statusBarHeight !== undefined)
    check(
      Number.isFinite(statusBarHeight) &&
        statusBarHeight >= 0 &&
        (!size || statusBarHeight < size.height),
      "invalid status bar",
    );
  if (fontScale !== undefined)
    check(Number.isFinite(fontScale) && fontScale > 0, "invalid font scale");
  return {
    viewport: size,
    metadata: {
      deviceModel,
      platform,
      osVersion,
      controller,
      source,
      safeArea,
      statusBarHeight,
      fontScale,
    },
  };
}

export const mobile = {
  surfaceType: "mobile",
  defaultRepository: "Wladefant/heylolo-app",
  normalizeKey(name, { product, repository } = {}) {
    return canonicalCapture({ name }, product, repository).name;
  },
  detectFrame: () => "phone",
  capture(screen, { product, repository } = {}) {
    const row = canonicalCapture(screen, product, repository);
    return {
      ...row,
      surfaceType: "mobile",
      canonicalId: row.name,
      routeOrUrl: row.route ?? row.sourceName ?? row.name,
      frame: this.detectFrame(row),
      metadata: row.metadata ?? {},
    };
  },
  async ingestRun(input, v = {}) {
    const files = inventory(input);
    const media = v.media ?? input;
    const mediaFiles = media === input ? files : inventory(media);
    const environment = files.includes("mobile-run.json")
      ? mobileEnvironment(read(path.join(input, "mobile-run.json")))
      : {};
    const native = fs.existsSync(path.join(input, "export-manifest.json"));

    const manifest = native
      ? read(path.join(input, "export-manifest.json"))
      : null;
    if (native) {
      const latest = read(path.join(input, "agent/latest.json"));
      check(
        latest.commit_sha === manifest.source_sha &&
          latest.provenance_verified === true &&
          latest.provenance_status === "verified_git_tree",
        "unverified evidence source",
      );
      check(
        manifest.contract === "heylolo-evidence.native-export.v1" &&
          manifest.native_workspace_valid === true &&
          manifest.files?.["explore/catalog.json"] &&
          manifest.files["agent/latest.json"] &&
          Object.keys(manifest.files).length === files.length - 1,
        "invalid native export",
      );
      check(!v.commit || v.commit === manifest.source_sha, "commit mismatch");
    }
    async function ingestPhone({ id, commit, timestamp, save, screens }) {
      check(!native && !v.media, "expected standalone phone map");
      const { ExploreStore, validateMap } =
        await import("../../dist/map/store.js");
      const source = new ExploreStore(input);
      const map = await source.read();
      check(
        map.run.controller === "wda" &&
          map.run.status === "complete" &&
          map.run.id === id &&
          map.run.build.gitCommit === commit &&
          map.run.createdAt === timestamp &&
          map.screens.length,
        "invalid phone run",
      );
      const product = map.run.bundleId;
      const details = mobileEnvironment({
        ...map.run.environment,
        controller: map.run.controller,
        platform: map.run.platform,
        source: map.run.build.source,
      });
      const allowed = new Set(files);
      for (const artifact of map.artifacts) {
        check(
          /^artifacts\/(screenshots|videos)\/[a-zA-Z0-9_-]+\.(webp|mp4)$/.test(
            artifact.path,
          ) && allowed.has(artifact.path),
          "invalid phone media",
        );
      }
      check(!(await validateMap(map, source)).length, "invalid phone map");
      const urls = new Map();
      for (const artifact of map.artifacts) {
        const file = artifact.path;
        urls.set(
          file,
          await save(
            path.join(input, file),
            file,
            path.extname(file),
            artifact,
          ),
        );
      }
      for (const screen of map.screens) {
        const clip = screen.clips?.at(-1);
        const obs = map.observations.find(
          (o) => o.id === screen.observationIds.at(-1),
        );
        const poster = urls.get(
          map.artifacts.find((a) => a.id === obs?.screenshotArtifactId)?.path,
        );
        check(poster && (!clip || urls.has(clip.src)), "missing phone media");
        screens.push({
          ...details,
          name: screen.id,
          title: screen.title,
          route: screen.route,
          poster,
          ...(clip && { clip: urls.get(clip.src) }),
        });
      }
      await save(source.mapPath, "screen-map.json", ".bin");
      if (files.includes("history.json"))
        await save(path.join(input, "history.json"), "history.json", ".bin");
      return product;
    }
    const groups = new Map();
    for (const file of v.phone ? [] : mediaFiles) {
      if (!/\.(png|webp|jpe?g|mov|mkv|mjpeg|mjpg|mp4)$/i.test(file)) continue;
      const source = path.join(media, file);
      const name = file.replace(/\.[^.]+$/, "");
      const kind = /\.(mov|mkv|mjpeg|mjpg|mp4)$/i.test(file)
        ? "video"
        : "still";
      const group = groups.get(name) ?? {};
      check(!group[kind], "ambiguous screen " + name);
      group[kind] = source;
      groups.set(name, group);
    }

    return {
      sourceSha: manifest?.source_sha,
      async stage(context) {
        const { save } = context;
        if (native)
          for (const file of files) {
            if (file === "export-manifest.json") continue;
            check(
              manifest.files[file] && /^(agent|explore)\//.test(file),
              "unexpected export file " + file,
            );
            await save(
              path.join(input, file),
              file,
              ".bin",
              manifest.files[file],
            );
          }
        if (!v.phone) return { native };
        const product = await ingestPhone(context);
        return { native, product, map: "screen-map.json" };
      },
      entries: Array.from(groups, ([name, media]) => ({
        capture: { name, ...environment },
        ...media,
      })),
    };
  },
};
