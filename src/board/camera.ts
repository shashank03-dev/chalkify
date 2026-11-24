// Auto-zoom: glide to each new drawing, but never fight the teacher. Any camera move we did not start
// (wheel, pinch, hand pan, keyboard zoom) holds auto-zoom off for CAMERA.holdMs.
import type { Rect } from "@contracts/types";

export const CAMERA = { holdMs: 5000, durationMs: 600, paddingPx: 112, maxZoom: 1 } as const; // padding clears the mic pill

/** The slice of tldraw's Editor this needs (kept small so it can be faked in tests). */
export interface CameraEditor {
  zoomToBounds(b: Rect, opts: { inset: number; targetZoom: number; animation: { duration: number; easing: (t: number) => number } }): unknown;
  on(name: "event", fn: (info: { type: string }) => void): unknown;
  off(name: "event", fn: (info: { type: string }) => void): unknown;
  store: { listen(fn: (entry: { changes: { updated: Record<string, unknown> } }) => void, filter: { scope: "session" }): () => void };
}

export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export class CameraFollow {
  private lastManual = -Infinity;
  private oursUntil = -Infinity;
  private readonly offStore: () => void;
  private readonly onEvent = (info: { type: string }) => {
    if (info.type === "wheel" || info.type === "pinch") this.lastManual = this.now();
  };

  constructor(private readonly editor: CameraEditor, private readonly now: () => number = Date.now, private readonly reducedMotion: () => boolean = () => false) {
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
    const t = this.now();
    if (t - this.lastManual < CAMERA.holdMs) return false;
    const duration = this.reducedMotion() ? 0 : CAMERA.durationMs; // reduced motion: jump, no glide
    this.oursUntil = t + duration + 100;
    this.editor.zoomToBounds(bounds, { inset: CAMERA.paddingPx * 2, targetZoom: CAMERA.maxZoom, animation: { duration, easing: easeInOutCubic } });
    return true;
  }

  dispose() {
    this.editor.off("event", this.onEvent);
    this.offStore();
  }
}
