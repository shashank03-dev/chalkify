// Feeds a tldraw editor into the recorder (playback skill rule 2): every change to the board's records (AI drawings,
// the teacher's own ink, moves, erases, undo, rings and flow dots), every camera move, and which board is shown.
// Only the slice of the editor it uses, so it is testable without tldraw.

type Rec = { id: string; typeName: string; [k: string]: unknown };
type Diff = { changes: { added: Record<string, Rec>; updated: Record<string, [Rec, Rec]>; removed: Record<string, Rec> } };
export interface TapEditor {
  store: { listen(fn: (d: Diff) => void, o: { scope: "document" | "session"; source: "all" }): () => void; allRecords(): Rec[] };
  getCurrentPageId(): string;
  getCamera(): { x: number; y: number; z: number };
  getViewportScreenBounds(): { w: number; h: number };
}
export interface Sink { event(e: { k: string; [field: string]: unknown }): void }

/** Records that make up what is on the boards (not the user's session state). */
const BOARD = new Set(["shape", "page", "asset", "binding"]);

/** The boards as they are now: where playback starts from. */
export function snapshotOf(editor: TapEditor): Record<string, unknown> {
  const v = editor.getViewportScreenBounds();
  return { records: editor.store.allRecords().filter((r) => BOARD.has(r.typeName)), page: editor.getCurrentPageId(), camera: editor.getCamera(), screen: { w: v.w, h: v.h } };
}

export function tapEditor(editor: TapEditor, sink: Sink): () => void {
  const offDoc = editor.store.listen(({ changes: c }) => {
    const added = Object.values(c.added), updated = Object.values(c.updated).map(([, to]) => to), removed = Object.keys(c.removed);
    if (added.length || updated.length || removed.length) sink.event({ k: "store", added, updated, removed });
  }, { scope: "document", source: "all" });
  const offSession = editor.store.listen(({ changes: c }) => {
    for (const [from, to] of Object.values(c.updated)) {
      if (to.typeName === "camera") sink.event({ k: "camera", id: to.id, x: to.x, y: to.y, z: to.z });
      if (to.typeName === "instance" && typeof to.currentPageId === "string" && to.currentPageId !== from.currentPageId) sink.event({ k: "page", id: to.currentPageId });
      const a = from.screenBounds as { w: number; h: number } | undefined, b = to.screenBounds as { w: number; h: number } | undefined;
      if (to.typeName === "instance" && b && (a?.w !== b.w || a?.h !== b.h)) sink.event({ k: "screen", w: b.w, h: b.h });
    }
  }, { scope: "session", source: "all" });
  return () => { offDoc(); offSession(); };
}
