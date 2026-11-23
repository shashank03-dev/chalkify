// Runtime-free types shared by the sync room, the orchestrator and tests.
import type { Rect } from "@contracts/types";
import type { AiShapeMeta } from "../../src/canvas/records";
import type { ShapeSpec } from "../../src/canvas/shapes/mapping";

/** AI writes from the orchestrator (server client). */
export type AiWrite =
  | { kind: "create"; id: string; rect: Rect; label: string; meta: AiShapeMeta; spec?: ShapeSpec | null }
  | { kind: "connect"; id: string; from: Rect; to: Rect; label: string; meta: AiShapeMeta }
  | { kind: "update"; id: string; patch: Record<string, unknown> }
  | { kind: "delete"; id: string };
