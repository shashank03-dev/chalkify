// Auto-zoom: glide to each new drawing, but never fight the teacher. Any camera move we did not start
// (wheel, pinch, hand pan, keyboard zoom) holds auto-zoom off for CAMERA.holdMs.
import type { Rect } from "@contracts/types";

export const CAMERA = { holdMs: 5000, durationMs: 600, paddingPx: 112, maxZoom: 1, partMaxZoom: 2 } as const; // padding clears the mic pill

/** The slice of tldraw's Editor this needs (kept small so it can be faked in tests). */
export interface CameraEditor {
  zoomToBounds(b: Rect, opts: { inset: number; targetZoom: number; animation: { duration: number; easing: (t: number) => number } }): unknown;
  on(name: "event", fn: (info: { type: string }) => void): unknown;
  off(name: "event", fn: (info: { type: string }) => void): unknown;
  store: { listen(fn: (entry: { changes: { updated: Record<string, unknown> } }) => void, filter: { scope: "session" }): () => void };
  /** Needed only when something covers part of the screen (the right panel): the board frames around it. */
  getViewportScreenBounds?(): { w: number; h: number };
  setCamera?(c: { x: number; y: number; z: number }, opts: { animation: { duration: number; easing: (t: number) => number } }): unknown;
}

/**
 * The camera that shows `b` whole in the part of a `screen` not covered by `cover` px on its right (the roadmap panel),
 * with `pad` px around it and never closer than `maxZoom`. tldraw's camera: screen = (page + camera) * z.
 */
export function frameAround(b: Rect, screen: { w: number; h: number }, cover: number, pad: number, maxZoom: number): { x: number; y: number; z: number } {
  const w = Math.max(1, screen.w - cover - 2 * pad), h = Math.max(1, screen.h - 2 * pad);
  const z = Math.min(maxZoom, w / Math.max(b.w, 1), h / Math.max(b.h, 1));
  return { x: (screen.w - cover) / 2 / z - (b.x + b.w / 2), y: screen.h / 2 / z - (b.y + b.h / 2), z };
}

export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export class CameraFollow {
  private lastManual = -Infinity;
  private oursUntil = -Infinity;
  private readonly offStore: () => void;
  private readonly onEvent = (info: { type: string }) => {
    if (info.type === "wheel" || info.type === "pinch") this.lastManual = this.now();
  };

  /** `cover`: screen px hidden on the right by the side panel (0 when it is closed or there is none). */
  constructor(private readonly editor: CameraEditor, private readonly now: () => number = Date.now, private readonly reducedMotion: () => boolean = () => false, private readonly cover: () => number = () => 0) {
    this.oursUntil = now() + 1000; // tldraw settles the camera on mount; that is not the teacher
    editor.on("event", this.onEvent);
    this.offStore = editor.store.listen(
      (entry) => {
        const cameraMoved = Object.keys(entry.changes.updated).some((id) => id.startsWith("camera:"));
        if (cameraMoved && this.now() > this.oursUntil) this.lastManual = this.now();
      },
      { scope: "session" },
    );
  }

  /** True when it moved the camera. */
  follow(bounds: Rect): boolean {
    if (this.now() - this.lastManual < CAMERA.holdMs) return false;
    this.show(bounds);
    return true;
  }

  /** Frames `bounds` even if the teacher just moved the board: they asked for it ("zoom in on the formula"). */
  show(bounds: Rect, maxZoom: number = CAMERA.maxZoom) {
    const t = this.now();
    const duration = this.reducedMotion() ? 0 : CAMERA.durationMs; // reduced motion: jump, no glide
    this.oursUntil = t + duration + 100;
    const animation = { duration, easing: easeInOutCubic }, cover = this.cover(), e = this.editor;
    // The panel covers the right of the screen: frame the drawing in what is left, so its edge never sits under it.
    if (cover > 0 && e.getViewportScreenBounds && e.setCamera) e.setCamera(frameAround(bounds, e.getViewportScreenBounds(), cover, CAMERA.paddingPx, maxZoom), { animation });
    else e.zoomToBounds(bounds, { inset: CAMERA.paddingPx * 2, targetZoom: maxZoom, animation });
  }

  dispose() {
    this.editor.off("event", this.onEvent);
    this.offStore();
  }
}
