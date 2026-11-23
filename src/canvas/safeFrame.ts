// Per-room safe frame (spec 4.8, edge case 13). Canvas coordinates only.
import type { ProjectorProfile, Rect, SafeFrame, Viewport } from "@contracts/types";

/** Default profile when a room has none saved: 1080p, 5% inset, 28 px back-row minimum. */
export const DEFAULT_PROJECTOR: ProjectorProfile = { width: 1920, height: 1080, aspect: "16:9", safeInsetPct: 5, minFontPx: 28 };

/**
 * The part of the canvas the projector really shows, in canvas coordinates.
 * Viewport convention used across this part: (x, y) is the canvas point at the top-left of the screen.
 * minFontPx is converted to canvas units so text placed at that size reads at the profile minimum on the projector.
 */
export function safeFrameFor(profile: ProjectorProfile, viewport: Pick<Viewport, "x" | "y" | "zoom">): SafeFrame {
  const zoom = viewport.zoom > 0 ? viewport.zoom : 1;
  const inset = Math.min(Math.max(profile.safeInsetPct, 0), 45) / 100;
  const w = profile.width / zoom;
  const h = profile.height / zoom;
  return {
    x: viewport.x + w * inset,
    y: viewport.y + h * inset,
    w: w * (1 - 2 * inset),
    h: h * (1 - 2 * inset),
    minFontPx: profile.minFontPx / zoom,
  };
}

/** Moves (and if needed shrinks, keeping aspect) a rect so it sits fully inside the frame. */
export function clampRectToFrame(rect: Rect, frame: Rect): Rect & { scale: number } {
  const scale = Math.min(1, frame.w / Math.max(rect.w, 1e-9), frame.h / Math.max(rect.h, 1e-9));
  const w = rect.w * scale;
  const h = rect.h * scale;
  const x = Math.min(Math.max(rect.x, frame.x), frame.x + frame.w - w);
  const y = Math.min(Math.max(rect.y, frame.y), frame.y + frame.h - h);
  return { x, y, w, h, scale };
}

export function rectInside(rect: Rect, frame: Rect, eps = 1e-6): boolean {
  return rect.x >= frame.x - eps && rect.y >= frame.y - eps && rect.x + rect.w <= frame.x + frame.w + eps && rect.y + rect.h <= frame.y + frame.h + eps;
}

/** Never let AI text drop below the back-row minimum. */
export function clampFontPx(px: number, frame: SafeFrame): number {
  return Math.max(px, frame.minFontPx);
}

/** Smallest scale a block whose base font is `baseFontPx` may shrink to. */
export function minScaleFor(baseFontPx: number, frame: SafeFrame): number {
  return Math.min(1, frame.minFontPx / Math.max(baseFontPx, 1e-9));
}

/**
 * Scale (>= 1) a component must be drawn at so its smallest label meets the back-row minimum.
 * R's layout stage applies it when sizing library components inside the safe frame.
 */
export function scaleForMinFont(smallestFontPx: number, frame: SafeFrame): number {
  return Math.max(1, frame.minFontPx / Math.max(smallestFontPx, 1e-9));
}

/** Smallest font-size used in an SVG string (component renderers set font-size on every text). */
export function minFontInSvg(svg: string): number | null {
  const sizes = [...svg.matchAll(/font-size="([\d.]+)"/g)].map((m) => Number(m[1]));
  return sizes.length ? Math.min(...sizes) : null;
}
