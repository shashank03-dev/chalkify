// Rows for `ai_actions` (contracts/db.ts AiAction). R fills id, org_id, lecture_id and ts when persisting.
import type { AiAction } from "@contracts/db";

export type AiActionLog = Pick<AiAction, "action" | "node_id" | "confidence" | "accepted" | "dismissed" | "meta">;
export type AiActionLogger = (row: AiActionLog) => void;

export const newId = (prefix: string): string =>
  `${prefix}_${typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2)}`;
