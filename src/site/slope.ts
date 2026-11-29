// The hero's ground: one chalk line bent into a smile, high at both ends and low in the middle, with the characters
// standing on it at even steps along the line. Pure geometry, no DOM.

/** The ground's box (viewBox units). Its top leaves room for the highest character above its feet. */
export const SLOPE_BOX = { w: 1000, h: 320 } as const;
type Pt = [number, number];
/** The ground as one cubic, a smile: both ends high and level, the middle low. */
export const SLOPE: [Pt, Pt, Pt, Pt] = [[20, 126], [290, 320], [710, 320], [980, 126]];
/** A character's width, as a share of the box width. */
export const CHAR_SHARE = 0.104;

export const slopePath = () => `M${SLOPE[0].join(" ")} C${SLOPE[1].join(" ")} ${SLOPE[2].join(" ")} ${SLOPE[3].join(" ")}`;

function at(t: number): Pt {
  const u = 1 - t, [a, b, c, d] = SLOPE;
  const k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t] as const;
  return [k[0] * a[0] + k[1] * b[0] + k[2] * c[0] + k[3] * d[0], k[0] * a[1] + k[1] * b[1] + k[2] * c[1] + k[3] * d[1]];
}

/**
 * Where each of `n` characters stands: its feet on the line, evenly spaced by distance along it, kept half a
 * character in from each end. Returned as percentages of the box (x from the left, y from the top).
 */
export function standOn(n: number): { x: number; y: number }[] {
  if (!(n > 0)) return [];
  const steps = 400, pts = Array.from({ length: steps + 1 }, (_, i) => at(i / steps));
  const len = [0];
  for (let i = 1; i <= steps; i++) len.push(len[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
  const total = len[steps]!, pad = (CHAR_SHARE * SLOPE_BOX.w) / 2;
  return Array.from({ length: n }, (_, i) => {
    const want = n === 1 ? total / 2 : pad + ((total - 2 * pad) * i) / (n - 1);
    let j = 1;
    while (j < steps && len[j]! < want) j++;
    const f = (want - len[j - 1]!) / (len[j]! - len[j - 1]!);
    const x = pts[j - 1]![0] + (pts[j]![0] - pts[j - 1]![0]) * f, y = pts[j - 1]![1] + (pts[j]![1] - pts[j - 1]![1]) * f;
    return { x: (x / SLOPE_BOX.w) * 100, y: (y / SLOPE_BOX.h) * 100 };
  });
}
