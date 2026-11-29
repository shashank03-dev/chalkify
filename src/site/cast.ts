// What the page needs to know about the characters without the drawing engine: their names, eyes and moving parts.
// The art itself is drawn by src/site/art.ts and served as files from /art.

export type CharacterId = "mic" | "marker" | "arrow" | "eraser" | "clapper";
export const CHARACTER_IDS: CharacterId[] = ["mic", "marker", "arrow", "eraser", "clapper"];

/** All characters share one 200 x 220 box; feet on y = 206. */
export const CHAR_BOX = { w: 200, h: 220 } as const;

export interface Eye { cx: number; cy: number; r: number }

export const CAST: Record<CharacterId, { eyes: Eye[]; act: boolean; limb?: { pivot: [number, number] } }> = {
  mic: { eyes: [{ cx: 84, cy: 80, r: 12 }, { cx: 116, cy: 80, r: 12 }], act: true },
  marker: { eyes: [{ cx: 86, cy: 100, r: 12 }, { cx: 114, cy: 98, r: 12 }], act: true },
  arrow: { eyes: [{ cx: 70, cy: 150, r: 11 }, { cx: 94, cy: 146, r: 11 }], act: true },
  eraser: { eyes: [{ cx: 54, cy: 142, r: 11 }, { cx: 82, cy: 142, r: 11 }], act: true },
  clapper: { eyes: [{ cx: 84, cy: 134, r: 13 }, { cx: 120, cy: 134, r: 13 }], act: false, limb: { pivot: [42, 80] } },
};

/** Pupil size against the eye, and how far a pupil may travel from the eye's centre (viewBox units). */
export const PUPIL = { ratio: 0.46, margin: 1.5 } as const;
export const pupilReach = (e: Eye) => Math.max(0, e.r - e.r * PUPIL.ratio - PUPIL.margin);

/** A pupil's offset toward a pointer `dx, dy` px away (in the character's own px), never past the eye's rim. */
export function lookAt(e: Eye, dx: number, dy: number, pxPerUnit: number): { x: number; y: number } {
  const d = Math.hypot(dx, dy);
  if (!(d > 0) || !(pxPerUnit > 0)) return { x: 0, y: 0 };
  const reach = pupilReach(e), pull = Math.min(reach, d / pxPerUnit / 14);
  return { x: (dx / d) * pull, y: (dy / d) * pull };
}

export const artUrl = (name: string) => `/art/${name}.svg`;
