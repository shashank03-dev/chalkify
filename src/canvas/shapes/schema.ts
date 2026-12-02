// React-free prop validators for the custom shapes, shared by the browser (ChalkShapes.tsx)
// and the sync Durable Object, which must know every shape type it stores.
import { T } from "@tldraw/validate";
import { SHAPE_TYPES } from "./shapeTypes";

export const CHALK_SHAPE_PROPS = {
  [SHAPE_TYPES.component]: { component: T.string, version: T.string, params: T.string, mode: T.string, step: T.number, w: T.number, h: T.number, ai: T.boolean },
  [SHAPE_TYPES.sticker]: { sticker: T.string, w: T.number, h: T.number },
  [SHAPE_TYPES.formula]: { payload: T.string, w: T.number, h: T.number, ai: T.boolean },
  [SHAPE_TYPES.hand]: { text: T.string, w: T.number, h: T.number, fontPx: T.number, fontUrl: T.string, ai: T.boolean, seed: T.string },
  [SHAPE_TYPES.freeform]: { svg: T.string, w: T.number, h: T.number, ai: T.boolean },
  [SHAPE_TYPES.code]: { payload: T.string, w: T.number, h: T.number, ai: T.boolean },
  [SHAPE_TYPES.opening]: { stage: T.string, text: T.string, fontPx: T.number, ink: T.string, underline: T.boolean, logo: T.string, w: T.number, h: T.number, seed: T.string },
} as const;

/** `shapes` entries for createTLSchema on the server. */
export const CHALK_SHAPE_SCHEMAS = Object.fromEntries(Object.entries(CHALK_SHAPE_PROPS).map(([k, props]) => [k, { props }]));
