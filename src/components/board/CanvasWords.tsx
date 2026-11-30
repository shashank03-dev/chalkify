"use client";
// Fixing words on the board itself: double-click a drawing placed from the library and each of its words becomes a
// box right where it is drawn. Type, then Enter (or click away) and the drawing is redrawn with the new words by the
// same renderer; Escape leaves it as it was. Undo takes a change back. Words with no place on the drawing (a setting
// the drawing doesn't print as it is) get their boxes just under it.
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useEditor, type TLShape, type TLShapePartial } from "tldraw";
import { rewrite, wordsOf, WORD_MAX, type Placed, type Word } from "@/board/libraryEdit";
import { domShapeElement } from "@/board/tldrawPort";
import { en } from "@/i18n/en";

const t = en.board.library;
interface Box { word: Word; x: number; y: number; w: number; h: number }
interface Open { shape: TLShape; boxes: Box[]; first: string }

/** Where each word is drawn on screen: its handwritten label (`g[data-label]` with the word as its text). */
function boxesFor(shape: TLShape, words: Word[], under: DOMRect): Box[] {
  const el = domShapeElement(shape.id);
  // Only the boil frame on screen now: the others are the same words, hidden, with no size.
  const labels = el ? [...el.querySelectorAll<SVGGElement>("g[data-label][font-size]")].filter((g) => g.getBoundingClientRect().width > 0) : [];
  const used = new Set<SVGGElement>();
  let stack = 0;
  const found = words.map((word) => {
    const g = labels.find((x) => !used.has(x) && x.getAttribute("data-label") === word.value);
    const r = g?.getBoundingClientRect();
    if (!g || !r || r.width <= 0) return { word, r: null };
    used.add(g);
    return { word, r };
  });
  // One size for every box on a drawing (the shortest label's height, so a descender doesn't make one box bigger).
  const hs = found.flatMap((f) => (f.r ? [f.r.height] : [])).sort((a, b) => a - b);
  const h = (hs[0] ?? 24) + 8;
  return found.map(({ word, r }) => {
    if (r) return { word, x: r.left - 6, y: r.top + r.height / 2 - h / 2, w: Math.max(r.width + 32, 96), h };
    const y = under.bottom + 8 + stack++ * (h + 8);
    return { word, x: under.left, y, w: Math.max(under.width, 200), h };
  });
}

export function CanvasWords({ onNote }: { onNote: (note: string) => void }) {
  const editor = useEditor();
  const [open, setOpen] = useState<Open | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const root = useRef<HTMLFormElement>(null);

  const close = useCallback((save: boolean) => {
    const o = open;
    setOpen(null);
    if (!o || !save) return;
    const r = rewrite(o.shape as unknown as Placed, draft);
    if (r) {
      editor.run(() => {
        editor.markHistoryStoppingPoint("reword");
        editor.updateShape({ id: o.shape.id, type: o.shape.type, props: r.props, meta: r.meta } as unknown as TLShapePartial);
      });
      onNote(t.redrawn(String(o.shape.meta.title ?? "")));
    } else if (o.boxes.some((b) => { const v = (draft[b.word.id] ?? "").trim(); return v && v !== b.word.value; })) {
      onNote(t.wordsRefused);
    }
  }, [open, draft, editor, onNote]);

  // Double-click on a library drawing: its words become editable where they are. Caught on the second press, before
  // tldraw, which would read a double-click on a drawing it can't edit as "write text here".
  useEffect(() => {
    const box = editor.getContainer();
    let last: { id: string; t: number; x: number; y: number } | null = null;
    /** The topmost library drawing with words under the point. */
    const under = (x: number, y: number) => {
      const at = editor.screenToPage({ x, y });
      return editor.getCurrentPageShapesSorted().toReversed().find((s) => editor.getShapePageBounds(s)?.containsPoint(at) && wordsOf(s as unknown as Placed));
    };
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || editor.getCurrentToolId() !== "select") return;
      const shape = under(e.clientX, e.clientY);
      const twice = shape && last && last.id === shape.id && e.timeStamp - last.t < 450 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 8;
      last = shape ? { id: shape.id, t: e.timeStamp, x: e.clientX, y: e.clientY } : null;
      const words = shape && wordsOf(shape as unknown as Placed);
      const el = shape && domShapeElement(shape.id);
      if (!twice || !shape || !words || !el) return;
      last = null;
      e.preventDefault();
      e.stopPropagation();
      editor.select(shape.id);
      const boxes = boxesFor(shape, words, el.getBoundingClientRect());
      // The word nearest where they clicked gets the cursor.
      const far = (b: Box) => Math.hypot(Math.max(b.x - e.clientX, 0, e.clientX - b.x - b.w), Math.max(b.y - e.clientY, 0, e.clientY - b.y - b.h));
      const hit = boxes.reduce((best, b) => (far(b) < far(best) ? b : best));
      setDraft(Object.fromEntries(words.map((w) => [w.id, w.value])));
      setOpen({ shape, boxes, first: hit.word.id });
    };
    box.addEventListener("pointerdown", onDown, true);
    return () => box.removeEventListener("pointerdown", onDown, true);
  }, [editor]);

  // The view moving or the drawing changing under the boxes: they would be in the wrong place, so they save and close.
  useEffect(() => {
    if (!open) return;
    const cam = editor.getCamera();
    return editor.store.listen(() => {
      const c = editor.getCamera();
      if (c.x !== cam.x || c.y !== cam.y || c.z !== cam.z || !editor.getShape(open.shape.id)) close(true);
    }, { scope: "session" });
  }, [open, editor, close]);

  useEffect(() => {
    if (open) root.current?.querySelector<HTMLInputElement>(`[data-word="${CSS.escape(open.first)}"]`)?.select();
  }, [open]);

  if (!open) return null;
  return createPortal(
    <form ref={root} data-testid="canvas-words" aria-label={t.words(String(open.shape.meta.title ?? ""))}
      onSubmit={(e) => { e.preventDefault(); close(true); }}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(false); } }}
      onBlur={(e) => { if (!root.current?.contains(e.relatedTarget as Node | null)) close(true); }}
      className="canvas-words">
      {open.boxes.map((b, i) => (
        <input key={b.word.id} data-word={b.word.id} aria-label={t.word(i + 1)} value={draft[b.word.id] ?? ""} maxLength={WORD_MAX}
          onChange={(e) => setDraft((d) => ({ ...d, [b.word.id]: e.target.value }))}
          style={{ left: b.x, top: b.y, width: b.w, height: b.h, fontSize: Math.min(40, Math.max(13, b.h * 0.62)) }} />
      ))}
      <button type="submit" hidden />
    </form>,
    document.body,
  );
}
