// Headings whose letters change weight as the pointer comes near (the extrafazant.nl effect): each letter eases from
// its resting weight toward its "near" weight as the pointer gets within `radius` px of its centre. The grotesk half
// thins out (700 to 200) and the serif half fills in (300 to 800). Pure, so it is tested apart from the DOM.

export interface WeightRun { rest: number; near: number; radius: number }

/** The grotesk half of a heading. */
export const SANS: WeightRun = { rest: 700, near: 200, radius: 400 };
/** The serif half. */
export const SERIF: WeightRun = { rest: 300, near: 800, radius: 400 };

/**
 * The weight a letter `dist` px from the pointer should have: `rest` at the edge of the radius and beyond, `near`
 * right under the pointer, a smooth (cosine) falloff between. Never outside [rest, near]; bad input gives `rest`.
 */
export function weightAt(run: WeightRun, dist: number): number {
  const { rest, near, radius } = run;
  if (!(radius > 0) || !Number.isFinite(dist) || dist >= radius) return rest;
  const k = 0.5 * (1 + Math.cos((Math.PI * Math.max(0, dist)) / radius));
  const w = rest + (near - rest) * k;
  return Math.min(Math.max(rest, near), Math.max(Math.min(rest, near), w));
}

/** Text as words of letters, so a line only breaks between words. Spaces are kept as separators, not letters. */
export function lettersOf(text: string): string[][] {
  return text.split(/\s+/).filter(Boolean).map((w) => Array.from(w));
}
