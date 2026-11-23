// tldraw records for AI shapes, shared by the browser adapter and the server-side sync writer.
// Library components, stickers and library-miss diagrams use the custom shapes (ShapeSpec); anything else is a labelled geo box.
import type { Origin, PlannerAction, Rect } from "@contracts/types";
import type { ShapeSpec } from "./shapes/mapping";

export interface AiShapeMeta {
  [key: string]: string | number | boolean | null | string[] | Record<string, unknown>;
  origin: Origin;
  ai_action_id: string;
  segment_id: string;
  node_id: string | null;
  ai_controlled: boolean;
  component: string | null;
  version: string | null;
  params: Record<string, unknown>;
  terms: string[];
}

export function richText(text: string) {
  return {
    type: "doc",
    content: text.split("\n").map((t) => (t ? { type: "paragraph", content: [{ type: "text", text: t }] } : { type: "paragraph" })),
  };
}

export const toShapeId = (id: string) => (id.startsWith("shape:") ? id : `shape:${id}`);

export function geoProps(rect: Rect, label: string) {
  return {
    w: Math.max(1, rect.w), h: Math.max(1, rect.h), geo: "rectangle", dash: "solid", growY: 0, url: "", scale: 1,
    flipX: false, flipY: false, color: "violet", labelColor: "black", fill: "semi", size: "m", font: "draw",
    align: "middle", verticalAlign: "middle", richText: richText(label),
  };
}

export function arrowProps(from: Rect, to: Rect, label = "") {
  const start = { x: 0, y: 0 };
  const end = { x: to.x + to.w / 2 - (from.x + from.w / 2), y: to.y + to.h / 2 - (from.y + from.h / 2) };
  return {
    kind: "arc", elbowMidPoint: 0.5, dash: "solid", size: "m", fill: "none", color: "violet", labelColor: "black", bend: 0,
    start, end, arrowheadStart: "none", arrowheadEnd: "arrow", richText: richText(label), labelPosition: 0.5, font: "draw", scale: 1,
  };
}

export function aiMeta(action: PlannerAction, aiActionId: string, nodeId: string | null): AiShapeMeta {
  const ref = action.type === "create" ? action.ref : null;
  return {
    origin: "ai", ai_action_id: aiActionId, segment_id: action.segment_id, node_id: nodeId, ai_controlled: true,
    component: ref?.component ?? (action.type === "create" && action.freeform ? "freeform" : null), version: ref?.version ?? null,
    params: (ref?.params as Record<string, unknown>) ?? {}, terms: [],
  };
}

export function shapeLabel(title: string, terms: string[]): string {
  return terms.length ? `${title}\n${terms.join(" · ")}` : title;
}

/** Full shape record for server-side writes through TLSocketRoom.updateStore. */
export function geoRecord(id: string, rect: Rect, label: string, meta: AiShapeMeta, index = "a1", parentId = "page:page") {
  return {
    id: toShapeId(id), typeName: "shape", type: "geo", x: rect.x, y: rect.y, rotation: 0, index, parentId,
    isLocked: false, opacity: 1, meta, props: geoProps(rect, label),
  };
}

/** Server-side create: the same custom shape the browser adapter makes when a spec exists, else a labelled box. */
export function aiShapeRecord(id: string, rect: Rect, label: string, meta: AiShapeMeta, spec: ShapeSpec | null | undefined, index = "a1", parentId = "page:page") {
  if (!spec) return geoRecord(id, rect, label, meta, index, parentId);
  return {
    id: toShapeId(id), typeName: "shape", type: spec.type, x: rect.x, y: rect.y, rotation: 0, index, parentId,
    isLocked: false, opacity: 1, meta, props: { ...spec.props, w: Math.max(1, rect.w), h: Math.max(1, rect.h) },
  };
}
