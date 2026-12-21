import { z } from "zod";

const key = z.string().trim().min(1).max(512);
const body = z.string().trim().min(1).max(4000);
export const targetSchema = z.strictObject({
  screenId: key, canonicalScreenId: key, runId: key,
  blobSha: z.string().regex(/^[a-f0-9]{64}$/),
});
const location = targetSchema.extend({
  xNorm: z.number().min(0).max(1), yNorm: z.number().min(0).max(1),
  timeMs: z.int().nonnegative().optional(), frameIndex: z.int().nonnegative().optional(),
  category: z.enum(["fix", "change", "question", "approve"]),
});
export const newPin = location.extend({ body }).refine(p => p.frameIndex == null || p.timeMs != null);
export const patchPin = z.union([
  z.strictObject({ id: z.uuid(), body }),
  z.strictObject({ id: z.uuid(), status: z.enum(["open", "resolved"]) }),
]);
const identity = z.object({ id: key, name: key, verified: z.boolean() });
const role = z.enum(["owner", "guest"]);
export const pinSchema = location.extend({
  id: z.uuid(), status: z.enum(["open", "resolved"]), author: identity, role,
  messages: z.array(z.object({
    id: z.uuid(), author: identity, role, body, createdAt: z.int(),
    editedAt: z.int().nullable(), reactions: z.record(z.string(), z.array(z.string())),
  })).min(1),
});
export type Pin = z.infer<typeof pinSchema>;
export type PinTarget = z.infer<typeof targetSchema>;

export { normalizedPoint, videoPoint } from "./pin-geometry.js";
