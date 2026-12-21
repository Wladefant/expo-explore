import { useEffect, useMemo, useState } from "react";
import registry from "../../../../phone-atlas/apps/heylolo-screen-registry.json";
import {
  figmaReference,
  type FigmaHistory,
  type ReviewEnrichment,
} from "../../../../src/contracts/figma";

type Mode = "off" | "split" | "overlay";

async function load(file: string, signal: AbortSignal) {
  try {
    const response = await fetch("/api/atlas/" + file, { signal });
    if (response.ok) return (await response.json()) ?? {};
  } catch {
    /* Atlas is optional in local and standalone reports. */
  }
  return {};
}

export function useFigma(
  id: string,
  route: string | undefined,
  heylolo: boolean,
  enabled: boolean,
) {
  const embedded = (
    window as Window & { __EXPO_EXPLORE_HISTORY__?: FigmaHistory }
  ).__EXPO_EXPLORE_HISTORY__;
  const [data, setData] = useState<[ReviewEnrichment, FigmaHistory]>();
  const [choice, setChoice] = useState<Mode>("off");
  const [opacity, setOpacity] = useState(50);
  const [local, setLocal] = useState<{ id: string; url: string }>();
  const [failed, setFailed] = useState<string>();
  useEffect(
    () => () => {
      if (local) URL.revokeObjectURL(local.url);
    },
    [local],
  );
  useEffect(() => {
    if (!enabled || data) return;
    const controller = new AbortController();
    const sources = embedded
      ? Promise.resolve<[ReviewEnrichment, FigmaHistory]>([{}, embedded])
      : Promise.all([
          load("review-enrichment.v1.json", controller.signal),
          load("history.json", controller.signal),
        ]);
    sources.then((value) => {
      if (!controller.signal.aborted) setData(value);
    });
    return () => controller.abort();
  }, [enabled, data, embedded]);

  const canonical = useMemo(
    () =>
      data &&
      Object.entries(data[1].screens ?? {}).find(
        ([, chain]) =>
          Array.isArray(chain) && chain.some((c) => c?.sourceName === id),
      )?.[0],
    [data, id],
  );
  const screen = heylolo
    ? (registry.find(
        (s) =>
          s.id === (canonical ?? id) || s.aliases.some((alias) => alias === id),
      ) ?? registry.find((s) => route && s.route === route))
    : undefined;
  const nodes = screen?.figmaNodes ?? [];
  const reference =
    data &&
    (figmaReference(id, nodes, ...data) ??
      (screen && figmaReference(screen.id, nodes, ...data)));
  const url =
    local?.id === id
      ? local.url
      : reference && (embedded ? "" : "/api/atlas") + reference;
  const available = enabled && (nodes.length > 0 || !!reference);
  const src = available && url !== failed ? url : undefined;
  const mode = src ? choice : "off";
  const controls = available && (
    <div className="figma-controls">
      {src ? (
        <>
          <select
            aria-label="Figma comparison"
            value={mode}
            onChange={(event) => setChoice(event.target.value as Mode)}
          >
            <option value="off">Figma off</option>
            <option value="split">3-way split</option>
            <option value="overlay">Figma overlay</option>
          </select>
          {mode === "overlay" && (
            <label>
              Opacity {opacity}%
              <input
                type="range"
                min="0"
                max="100"
                value={opacity}
                onChange={(e) => setOpacity(e.target.valueAsNumber)}
              />
            </label>
          )}
        </>
      ) : (
        <label>
          {failed && failed === url ? "Image unavailable. " : ""}Figma{" "}
          {nodes[0]} · Choose export
          <input
            type="file"
            accept="image/png,image/webp,image/jpeg"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              setLocal({ id, url: URL.createObjectURL(file) });
              setChoice("split");
            }}
          />
        </label>
      )}
    </div>
  );
  const image =
    src && mode !== "off" ? (
      <img
        src={src}
        alt="Figma reference"
        onError={() => setFailed(src)}
        style={
          mode === "overlay"
            ? {
                position: "absolute",
                inset: 0,
                opacity: opacity / 100,
                pointerEvents: "none",
              }
            : undefined
        }
      />
    ) : null;
  return { controls, mode, image };
}
