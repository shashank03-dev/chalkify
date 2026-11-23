// One create path for AI, drag-drop and rehearsal: action -> tldraw shape type + props.
// R's CanvasAdapter.createShape calls this, so a dropped library item and an AI create are identical.
import type { ComponentRef, PlannerAction } from "@contracts/types";
import { registry } from "../../library/registry";
import { getSticker } from "../../library/stickers";
import { layoutFreeform, renderFreeformSvg } from "../../library/miss";

export const STICKER_COMPONENT = "cmp_sticker"; // pseudo component id for stickers in a ComponentRef
export const STICKER_VERSION = "1.0.0";

import { SHAPE_TYPES } from "./shapeTypes";
export { SHAPE_TYPES };

export type ShapeSpec =
  | { type: typeof SHAPE_TYPES.component; props: { component: string; version: string; params: string; mode: "static"; step: number; w: number; h: number; ai: boolean } }
  | { type: typeof SHAPE_TYPES.sticker; props: { sticker: string; w: number; h: number } }
  | { type: typeof SHAPE_TYPES.freeform; props: { svg: string; w: number; h: number; ai: boolean } };

export const stickerRef = (id: string): ComponentRef => ({ component: STICKER_COMPONENT, version: STICKER_VERSION, params: { sticker: id } });

/** Returns null for actions that do not create a shape or reference something unknown. */
export function shapeForAction(action: PlannerAction, origin: "ai" | "teacher"): ShapeSpec | null {
  if (action.type !== "create") return null;
  const ai = origin === "ai";
  if (action.ref?.component === STICKER_COMPONENT) {
    const id = String(action.ref.params.sticker ?? "");
    return getSticker(id) ? { type: SHAPE_TYPES.sticker, props: { sticker: id, w: 120, h: 120 } } : null;
  }
  if (action.ref) {
    const c = registry.get(action.ref.component, action.ref.version);
    if (!c || !c.params.safeParse(action.ref.params).success) return null;
    // Always static on creation (A7); the step counter starts at 0 but static shows every step.
    return { type: SHAPE_TYPES.component, props: { component: action.ref.component, version: action.ref.version, params: JSON.stringify(action.ref.params), mode: "static", step: 0, w: c.definition.bbox.w, h: c.definition.bbox.h, ai } };
  }
  if (action.freeform) {
    const l = layoutFreeform(action.freeform);
    return { type: SHAPE_TYPES.freeform, props: { svg: renderFreeformSvg(l), w: Math.max(l.bbox.w, 1), h: Math.max(l.bbox.h, 1), ai } };
  }
  return null;
}

/** What a library drop creates: the same `create` action the planner would emit. */
export function libraryCreateAction(ref: ComponentRef, newShapeId: string): PlannerAction {
  return { type: "create", shape_id: newShapeId, ref, segment_id: "manual" };
}
