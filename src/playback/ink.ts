// What Chalkify doesn't draw itself (the speaker's own ink, tldraw text, shapes and arrows), drawn by tldraw: each
// record is put on a hidden board and exported as SVG, for Playback's frames and the video.
import type { Fallback } from "./frame";
import type { Rec } from "./replay";

/**
 * Page units of margin around each drawing. Without it a straight arrow exports as an SVG 0 px tall, which can't be
 * drawn, and a stroke's edge is cut off.
 */
export const INK_PAD = 8;

/** The slice of tldraw's Editor this uses (so it is testable without a browser). */
export interface InkEditor {
  getPage(id: never): unknown;
  createPage(p: { id: never; name: string }): unknown;
  store: { put(records: never[]): void };
  getShapePageBounds(id: never): { x: number; y: number; w: number; h: number } | undefined;
  getSvgString(ids: never[], opts: { background: boolean; padding: number }): Promise<{ svg: string; width: number; height: number } | undefined>;
}

/** tldraw's own SVG of a record, placed where it sits on the page (its padding included); null when it has none. */
export function inkFallback(ed: InkEditor | null): Fallback {
  return async (r: Rec) => {
    if (!ed) return null;
    const pageId = String(r.parentId) as never;
    if (!ed.getPage(pageId)) ed.createPage({ id: pageId, name: "p" });
    ed.store.put([r as never]);
    const id = r.id as never, b = ed.getShapePageBounds(id);
    const out = await ed.getSvgString([id], { background: false, padding: INK_PAD });
    if (!out || !b) return null;
    return { svg: out.svg, x: b.x - INK_PAD, y: b.y - INK_PAD, w: Math.max(out.width, b.w + 2 * INK_PAD), h: Math.max(out.height, b.h + 2 * INK_PAD) };
  };
}
