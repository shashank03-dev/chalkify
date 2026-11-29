// The bento's live tiles, as plain rules (tested apart from the DOM): where a sorted line ends up, and how the deck's
// pile of papers turns over.

export type Lane = "draw" | "skip";

/**
 * A line dropped on a lane. The board decides, not the drop: a line goes to the lane it belongs in, and when it was
 * dropped on the other one the result says so (`moved`), so the tile can explain why it went back.
 */
export function settle(dropped: Lane | null, belongs: Lane): { lane: Lane | null; moved: boolean } {
  if (dropped === null) return { lane: null, moved: false };
  return { lane: belongs, moved: dropped !== belongs };
}

/** The pile after the front paper goes to the back: [a, b, c] -> [b, c, a]. An empty pile stays empty. */
export function turnOver<T>(pile: readonly T[]): T[] {
  return pile.length < 2 ? [...pile] : [...pile.slice(1), pile[0]!];
}

/** Where a paper sits by its place in the pile (0 is the front): further back is higher, smaller and more askew. */
export function pose(place: number): { x: number; y: number; rotate: number; scale: number; z: number } {
  const p = Math.max(0, Math.floor(Number.isFinite(place) ? place : 0));
  const tilt = [-2, 5, -6, 3];
  return { x: [0, 18, -20, 6][p] ?? 0, y: -p * 12, rotate: tilt[p] ?? 0, scale: 1 - Math.min(p, 3) * 0.045, z: 10 - p };
}
