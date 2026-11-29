// How it works, as numbers: which helper's turn it is at a point of the pinned scroll, and how much of a line has been
// "said" so far. Pure, so the scroll story is tested apart from the DOM.

/** The step at progress p (0..1) through n equal steps, and how far through that step (0..1). The end is the last step, done. */
export function stepAt(p: number, n: number): { i: number; t: number } {
  if (!(n > 0)) return { i: 0, t: 0 };
  const v = Number.isFinite(p) ? Math.min(1, Math.max(0, p)) : 0;
  if (v >= 1) return { i: n - 1, t: 1 };
  const x = v * n, i = Math.floor(x);
  return { i, t: x - i };
}

/** The first `k` (0..1) of `text`, by whole characters, the way a live caption fills in. */
export function typed(text: string, k: number): string {
  const chars = Array.from(text);
  const v = Number.isFinite(k) ? Math.min(1, Math.max(0, k)) : 0;
  return chars.slice(0, Math.round(v * chars.length)).join("");
}
