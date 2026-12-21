import { createHash } from "node:crypto";

// Local conversion only. Pinthread anchors are fractions of the media element.
export function toPinthread(pin) {
  const { xNorm: x, yNorm: y, messages, status, category, id, timeMs, frameIndex } = pin;
  return {
    id, page: "/map?screen=" + encodeURIComponent(pin.canonicalScreenId),
    anchor: { selector: '[data-pin-blob="' + pin.blobSha + '"]', text: "", x, y,
      width: 0, height: 0, pageX: 0, pageY: 0, viewportWidth: 0 },
    comments: messages, status, resolved: status === "resolved", resolvedBy: null,
    intent: category, createdAt: messages[0].createdAt, updatedAt: messages.at(-1).createdAt,
    atlas: { timeMs, frameIndex, screenId: pin.screenId, runId: pin.runId, blobSha: pin.blobSha },
  };
}

// Never forward free text, identities, paths, URLs or arbitrary identifiers to GitHub.
export function githubComment(pin) {
  const ref = createHash("sha256").update(String(pin.id)).digest("hex").slice(0, 16);
  const number = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
  const percent = value => number(Math.round(value * 10000)) / 100 + "%";
  const category = ["fix", "change", "question", "approve"].includes(pin.category) ? pin.category : "review";
  const when = pin.timeMs == null ? "" : ` · ${number(pin.timeMs)} ms` +
    (pin.frameIndex == null ? "" : ` · frame ${number(pin.frameIndex)}`);
  return { body: `Atlas pin ${ref} · ${category} · ${pin.status === "resolved" ? "resolved" : "open"}
` +
    `x ${percent(pin.xNorm)}, y ${percent(pin.yNorm)}${when} · ${number(pin.messages.length)} comments` };
}
