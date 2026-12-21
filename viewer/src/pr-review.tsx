import { useEffect, useRef } from "react";
import { mountReview } from "../../atlas-service/review.mjs";

import { mountReleases } from "../../atlas-service/releases.mjs";

export function PrReview({ releases = false }: { releases?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = host.current!;
    const controller = new AbortController();
    let cleanup: (() => void) | undefined;
    async function load() {
      const embedded = (
        window as Window & { __EXPO_EXPLORE_HISTORY__?: unknown }
      ).__EXPO_EXPLORE_HISTORY__;
      const response = embedded
        ? undefined
        : await fetch("/api/atlas/history.json", { signal: controller.signal });
      if (response && !response.ok) throw new Error();
      const history = embedded ?? (await response?.json());
      if (controller.signal.aborted) return;
      if (releases) mountReleases(element, history, embedded ? "" : "/api/atlas");
      else cleanup = mountReview(element, history, embedded ? "" : "/api/atlas");
    }
    load().catch(() => {
      if (!controller.signal.aborted)
        element.textContent =
          "Atlas history unavailable. Set EXPO_EXPLORE_ATLAS_ROOT to the published store.";
    });
    return () => {
      controller.abort();
      cleanup?.();
    };
  }, [releases]);
  return (
    <main style={{ height: "100dvh", overflow: "auto", padding: "3vw" }}>
      <a href="/?view=history">Back to history</a> · <a href={releases ? "/?view=pr" : "/releases"}>{releases ? "PR review" : "Releases"}</a>
      <h1>{releases ? "Visual release changelog" : "PR review"}</h1>
      <div ref={host}>Loading history…</div>
    </main>
  );
}
