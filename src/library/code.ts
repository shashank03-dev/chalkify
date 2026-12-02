// A code drawing in the house style: the program handwritten line by line in a card, its indentation kept, line
// numbers in a gutter, short notes beside key lines. When it runs (src/board/trace.ts), one frame per step: the line
// running now marked with a red arrow and box, the program's data beside the card (a stack, a queue, an array with
// its pointers, a linked list, a map or variables, a tree, a graph, its output), what changed in orange, and a
// caption that says what happened. Every frame of a drawing has the same size, so stepping never moves the board.
// Pure and deterministic (diagram-design): seeds come from the text and positions, never from time.
import { advancePx, HAND } from "@/canvas/handwriting/handwriting";
import { changedAt, partOf, statesOf, type CodeData, type Trace, type View, type ViewValue } from "@/board/trace";
import { boiled, DIAGRAM, gridLabel, TONES } from "./design";
import { arrow, circle, group, line, path, rect, text } from "./svg";

/** Sizes, in board px. `col`: the width of one character of indentation. */
export const CODE_LOOK = {
  pad: 22, arrow: 34, titlePx: 28, tagPx: 16, codePx: 22, lineH: 36, numPx: 15, gutter: 46, col: 12.8, notePx: 18, noteGap: 22,
  gap: 40, viewGap: 28, labelPx: 18, cellPx: 20, cellH: 44, cellMin: 54, capPx: 22, capLineH: 32, inputPx: 17,
} as const;

/** Colours by meaning: the line running now, pointers, what just changed, notes. */
export const CODE_INK = { now: TONES.red, mark: TONES.blue, changed: TONES.orange, note: TONES.blue } as const;

const L = CODE_LOOK;
const r1 = (v: number) => Math.round(v * 10) / 10;

/** Width of handwritten text (the same advance widths the handwriting lays out with). */
export function textW(s: string, px: number): number {
  const words = s.split(/\s+/).filter(Boolean);
  return words.reduce((w, x) => w + advancePx(x, px), 0) + Math.max(0, words.length - 1) * HAND.space * px;
}

/** Words wrapped into lines no wider than `maxW` (a word wider than the line gets a line of its own). */
export function wrapWords(s: string, px: number, maxW: number): string[] {
  const out: string[] = [];
  for (const w of s.split(/\s+/).filter(Boolean)) {
    const last = out.at(-1);
    if (last !== undefined && textW(`${last} ${w}`, px) <= maxW) out[out.length - 1] = `${last} ${w}`;
    else out.push(w);
  }
  return out;
}

/**
 * One line of code at (x, y): handwritten on a grid (gridLabel), L.col wide per character at the code's size, so
 * indentation lines up and dots and dashes never hide under the next letter.
 */
export const codeLine = (x: number, y: number, s: string, px: number = L.codePx, fill = "currentColor") => gridLabel(x, y, s, px, (L.col * px) / L.codePx, fill);

// ---------- the views ----------

interface Box { w: number; h: number }
/** How big a view is drawn: from every value it takes during the run, so its size never changes. */
interface ViewSize extends Box { cell: number; slots: number; depth: number; key: number; r: number }

const cellOf = (vals: ViewValue[]) => Math.max(L.cellMin, ...vals.flatMap((v) => v.items.map((s) => textW(s, L.cellPx) + 24)));
const marksW = (vals: ViewValue[]) => Math.max(0, ...vals.flatMap((v) => v.marks.map((m) => textW(m.name, L.labelPx))));

/** A view's size over all its values. */
export function viewSize(view: View, vals: ViewValue[]): ViewSize {
  const cell = cellOf(vals), slots = Math.max(1, ...vals.map((v) => v.items.length));
  const base = { cell, slots, depth: 0, key: 0, r: 0 };
  switch (view.kind) {
    case "stack": {
      const n = Math.max(3, slots), side = Math.max(textW("top", L.labelPx), marksW(vals)) + 34;
      return { ...base, slots: n, w: side + cell + 16, h: n * L.cellH + 14 };
    }
    case "queue": return { ...base, w: Math.max(3, slots) * (cell + 10) + 10, h: L.cellH + 30 + 30 };
    case "array": return { ...base, w: slots * cell + 2, h: L.cellH + 30 + 26 };
    case "list": return { ...base, w: slots * (cell + 40) + textW("null", L.labelPx) + 4, h: L.cellH + 30 + 30 };
    case "vars": case "map": {
      const key = Math.max(30, ...vals.flatMap((v) => v.pairs.map((p) => textW(p.key, L.cellPx))));
      const val = Math.max(L.cellMin, ...vals.flatMap((v) => v.pairs.map((p) => textW(p.value, L.cellPx) + 24)));
      const rows = Math.max(1, ...vals.map((v) => v.pairs.length));
      return { ...base, key, cell: val, slots: rows, w: key + 34 + val, h: rows * L.cellH };
    }
    case "tree": {
      const depth = Math.floor(Math.log2(slots));
      const r = Math.max(22, ...vals.flatMap((v) => v.items.map((s) => textW(s, L.cellPx) / 2 + 10)));
      return { ...base, depth, r, w: 2 ** depth * (2 * r + 18), h: (depth + 1) * (2 * r + 34) + 22 };
    }
    case "graph": {
      const r = Math.max(22, ...vals.flatMap((v) => v.items.map((s) => textW(s, L.cellPx) / 2 + 10)));
      const R = Math.max(70, (slots * (2 * r + 20)) / (2 * Math.PI));
      return { ...base, r, key: R, w: 2 * (R + r) + 2 * (marksW(vals) + 12), h: 2 * (R + r) + 34 };
    }
    case "output": {
      const lines = Math.max(1, ...vals.map((v) => v.items.length));
      return { ...base, slots: lines, w: Math.max(160, ...vals.flatMap((v) => v.items.map((s) => textW(s, L.inputPx) + 28))), h: lines * 28 + 18 };
    }
  }
}

/** Pointer names by item, joined when several point at the same item ("i, j"). */
const marksAt = (v: ViewValue) => {
  const m = new Map<number, string>();
  for (const x of v.marks) m.set(x.at, m.has(x.at) ? `${m.get(x.at)}, ${x.name}` : x.name);
  return m;
};

/** A cell: a hand-drawn box with its value, in orange when it just changed. */
const cell = (x: number, y: number, w: number, s: string, hot: boolean) =>
  rect(x, y, w, L.cellH - 6, "none", DIAGRAM.stroke.thin) + text(x + w / 2, y + L.cellH / 2 + 4, s, L.cellPx, "middle", hot ? CODE_INK.changed : "currentColor");

/** A pointer's name above an item with a short arrow down to it. */
const markDown = (cx: number, y: number, name: string) =>
  text(cx, y + L.labelPx, name, L.labelPx, "middle", CODE_INK.mark) + arrow(cx, y + L.labelPx + 4, cx, y + 28, DIAGRAM.stroke.thin, 9, CODE_INK.mark);

/** One view at (x, y), at its run size. `hot`: the part ids that just changed. */
export function viewSvg(view: View, v: ViewValue, size: ViewSize, x: number, y: number, hot: Set<string>): string {
  const id = view.id, cw = size.cell;
  const marks = marksAt(v);
  const piece = (pid: string, inner: string) => group(pid, inner);
  const markParts = (at: number, draw: (name: string) => string) => {
    const names = v.marks.filter((m) => m.at === at).map((m) => partOf.mark(id, m.name));
    return names.length ? piece(names[0]!, draw(marks.get(at)!)) : "";
  };
  let out = "";
  switch (view.kind) {
    case "stack": {
      const side = size.w - cw - 16, left = x + side, bottom = y + size.h - 4;
      // An open box: the pile grows up from its floor.
      out += path(`M${r1(left)} ${r1(y)} L${r1(left)} ${r1(bottom)} L${r1(left + cw + 16)} ${r1(bottom)} L${r1(left + cw + 16)} ${r1(y)}`, "none", DIAGRAM.stroke.normal);
      v.items.forEach((s, i) => {
        const top = bottom - 6 - (i + 1) * L.cellH;
        const pid = partOf.item(id, i);
        out += piece(pid, cell(left + 8, top + 3, cw, s, hot.has(pid)));
        const mid = top + L.cellH / 2;
        const name = marks.get(i) ?? (i === v.items.length - 1 && !v.marks.length ? "top" : null);
        if (name) {
          const draw = (n: string) => text(left - 14, mid + 6, n, L.labelPx, "end", CODE_INK.mark) + arrow(left - 10, mid, left + 4, mid, DIAGRAM.stroke.thin, 9, CODE_INK.mark);
          out += marks.has(i) ? markParts(i, draw) : piece(partOf.mark(id, "top"), draw(name));
        }
      });
      return out;
    }
    case "queue": {
      v.items.forEach((s, i) => {
        const cx = x + 5 + i * (cw + 10);
        const pid = partOf.item(id, i);
        out += piece(pid, cell(cx, y + 30, cw, s, hot.has(pid)));
        out += markParts(i, (n) => markDown(cx + cw / 2, y, n));
      });
      if (v.items.length) {
        const lastX = x + 5 + (v.items.length - 1) * (cw + 10) + cw / 2, base = y + 30 + L.cellH + 20;
        out += text(x + 5 + cw / 2, base, "front", L.labelPx - 2, "middle", CODE_INK.mark);
        if (v.items.length > 1) out += text(lastX, base, "back", L.labelPx - 2, "middle", CODE_INK.mark);
      }
      return out;
    }
    case "array": {
      for (let i = 0; i < size.slots; i++) {
        const cx = x + 1 + i * cw, s = v.items[i];
        if (s === undefined) continue;
        const pid = partOf.item(id, i);
        out += piece(pid, cell(cx, y + 30, cw, s, hot.has(pid)) + `<g opacity="0.55">${text(cx + cw / 2, y + 30 + L.cellH + 18, String(i), 14)}</g>`);
        out += markParts(i, (n) => markDown(cx + cw / 2, y, n));
      }
      return out;
    }
    case "list": {
      v.items.forEach((s, i) => {
        const cx = x + i * (cw + 40), mid = y + 30 + L.cellH / 2 - 3;
        const pid = partOf.item(id, i);
        out += piece(pid, cell(cx, y + 30, cw, s, hot.has(pid)) + arrow(cx + cw + 4, mid, cx + cw + 34, mid, DIAGRAM.stroke.thin, 10));
        out += markParts(i, (n) => markDown(cx + cw / 2, y, n));
        if (i === 0) out += text(cx + cw / 2, y + 30 + L.cellH + 20, "head", L.labelPx - 2, "middle", CODE_INK.mark);
      });
      const end = x + v.items.length * (cw + 40);
      out += text(end, y + 30 + L.cellH / 2 + 4, "null", L.labelPx, "start");
      return out;
    }
    case "vars": case "map": {
      v.pairs.forEach((p, i) => {
        const top = y + i * L.cellH, pid = partOf.pair(id, p.key);
        out += piece(pid, text(x + size.key, top + L.cellH / 2 + 4, p.key, L.cellPx, "end") + text(x + size.key + 17, top + L.cellH / 2 + 4, view.kind === "vars" ? "=" : ":", L.cellPx) + cell(x + size.key + 34, top + 3, cw, p.value, hot.has(pid)));
      });
      return out;
    }
    case "tree": {
      const at = (i: number) => {
        const d = Math.floor(Math.log2(i + 1)), j = i - (2 ** d - 1);
        return { cx: x + ((j + 0.5) * size.w) / 2 ** d, cy: y + 22 + size.r + d * (2 * size.r + 34) };
      };
      v.items.forEach((s, i) => {
        if (!s) return;
        const { cx, cy } = at(i), pid = partOf.item(id, i);
        let inner = "";
        if (i > 0) {
          const p = at((i - 1) >> 1), a = Math.atan2(cy - p.cy, cx - p.cx);
          inner += line(p.cx + Math.cos(a) * size.r, p.cy + Math.sin(a) * size.r, cx - Math.cos(a) * size.r, cy - Math.sin(a) * size.r, DIAGRAM.stroke.thin);
        }
        inner += circle(cx, cy, size.r, "none", DIAGRAM.stroke.thin) + text(cx, cy + 7, s, L.cellPx, "middle", hot.has(pid) ? CODE_INK.changed : "currentColor");
        out += piece(pid, inner);
        out += markParts(i, (n) => text(cx + size.r + 4, cy - size.r + 2, n, L.labelPx, "start", CODE_INK.mark));
      });
      return out;
    }
    case "graph": {
      // Spaced for the most nodes it ever has, so a node added later never moves the others.
      const R = size.key, n = size.slots, left = x + size.w / 2, top = y + 17 + R + size.r;
      const pos = (i: number) => ({ cx: left + R * Math.cos(-Math.PI / 2 + (2 * Math.PI * i) / n), cy: top + R * Math.sin(-Math.PI / 2 + (2 * Math.PI * i) / n) });
      for (const e of v.edges) {
        const a = pos(v.items.indexOf(e.from)), b = pos(v.items.indexOf(e.to)), ang = Math.atan2(b.cy - a.cy, b.cx - a.cx);
        out += piece(partOf.edge(id, e.from, e.to), line(a.cx + Math.cos(ang) * size.r, a.cy + Math.sin(ang) * size.r, b.cx - Math.cos(ang) * size.r, b.cy - Math.sin(ang) * size.r, DIAGRAM.stroke.thin));
      }
      v.items.forEach((s, i) => {
        const { cx, cy } = pos(i), pid = partOf.item(id, i);
        out += piece(pid, circle(cx, cy, size.r, "none", DIAGRAM.stroke.thin) + text(cx, cy + 7, s, L.cellPx, "middle", hot.has(pid) ? CODE_INK.changed : "currentColor"));
        out += markParts(i, (m) => circle(cx, cy, size.r + 7, "none", DIAGRAM.stroke.thin, CODE_INK.mark) + text(cx + (cx >= left ? 1 : -1) * (size.r + 12), cy - size.r, m, L.labelPx, cx >= left ? "start" : "end", CODE_INK.mark));
      });
      return out;
    }
    case "output": {
      out += rect(x, y, size.w, size.h, "none", DIAGRAM.stroke.thin);
      v.items.forEach((s, i) => {
        const pid = partOf.item(id, i);
        out += piece(pid, text(x + 14, y + 30 + i * 28, s, L.inputPx, "start", hot.has(pid) ? CODE_INK.changed : "currentColor"));
      });
      return out;
    }
  }
}

// ---------- the whole drawing ----------

/** A box relative to the drawing's top-left. */
export interface Rect { x: number; y: number; w: number; h: number }

export interface CodeLayout {
  w: number; h: number;
  /** The code card, and each line's row in it (index = line - 1). */
  card: Rect; lines: Rect[];
  codeX: number; noteX: number;
  /** Run only: where the data views go (each at its run size), the caption box and its widest line count. */
  views: { view: View; size: ViewSize; x: number; y: number }[];
  panel: Rect | null; caption: Rect | null; capLines: number;
}

const notesW = (d: CodeData) => Math.max(0, ...d.notes.map((n) => textW(`← ${n.text}`, L.notePx)));

/** Captions a run can show: each step's, the result, and the example it runs (before it starts). */
const captions = (t: Trace) => [...t.steps.map((s, i) => stepCaption(t, i)), doneCaption(t), readyCaption(t)];
const stepCaption = (t: Trace, i: number) => `Step ${i + 1} of ${t.steps.length}: ${t.steps[i]!.say}`;
const doneCaption = (t: Trace) => (t.result ? `Result: ${t.result}` : "Done.");
const readyCaption = (t: Trace) => (t.input ? `Runs with: ${t.input}` : "Ready to run.");

/** Where everything goes; the same for every frame of a drawing. */
export function codeLayout(d: CodeData): CodeLayout {
  const top = L.pad + L.titlePx + 18;
  const codeW = Math.max(160, ...d.lines.map((l) => l.length * L.col));
  const cardW = L.gutter + codeW + 26, cardH = d.lines.length * L.lineH + 20;
  // Room on the left for the arrow that marks the line running now.
  const card = { x: L.pad + L.arrow, y: top, w: cardW, h: cardH };
  const lines = d.lines.map((_, i) => ({ x: card.x, y: top + 10 + i * L.lineH, w: cardW, h: L.lineH }));
  const noteX = card.x + cardW + L.noteGap, nw = notesW(d);
  const titleW = textW(d.title, L.titlePx) + (d.language ? textW(d.language, L.tagPx) + 30 : 0);
  let right = Math.max(card.x + cardW, card.x + titleW, nw ? noteX + nw : 0);
  let bottom = top + cardH;
  const views: CodeLayout["views"] = [];
  let panel: Rect | null = null, caption: Rect | null = null, capLines = 0;
  if (d.trace) {
    const t = d.trace, states = statesOf(t);
    const px = right + L.gap;
    let y = top + L.inputPx + 18, pw = t.input ? textW(`Runs with: ${t.input}`, L.inputPx) : 0;
    for (const view of t.views) {
      const size = viewSize(view, states.map((s) => s[view.id]!));
      y += L.labelPx + 10;
      views.push({ view, size, x: px, y });
      pw = Math.max(pw, size.w, (view.label.length * L.col * L.labelPx) / L.codePx);
      y += size.h + L.viewGap;
    }
    panel = { x: px, y: top, w: pw, h: y - top };
    right = px + pw;
    bottom = Math.max(bottom, y - L.viewGap);
    const capW = Math.max(right - L.pad, 420);
    capLines = Math.max(1, ...captions(t).map((c) => wrapWords(c, L.capPx, capW - 28).length));
    caption = { x: L.pad, y: bottom + 24, w: capW, h: capLines * L.capLineH + 18 };
    right = Math.max(right, L.pad + capW);
    bottom = caption.y + caption.h;
  }
  return { w: Math.ceil(right + L.pad), h: Math.ceil(bottom + L.pad), card, lines, codeX: card.x + L.gutter, noteX, views, panel, caption, capLines };
}

/** What a frame shows: nothing running (null), a step, or the result once the run is over. */
export type CodeFrame = null | { step: number; done: boolean };

/** Line part ids (`l3` = line 3): what the board can point at, label or zoom to. */
export const linePart = (i: number) => `l${i + 1}`;
/** Parts that change on every step: the line marker and the caption. */
export const NOW_PART = "now", SAY_PART = "say";

/** The parts that draw in when a frame starts: the marker, the caption and the data that changed. */
export function framePartsIn(d: CodeData, f: CodeFrame): string[] {
  if (!d.trace || !f) return [];
  if (f.done) return [SAY_PART];
  return [NOW_PART, SAY_PART, ...changedAt(d.trace, statesOf(d.trace), f.step)];
}

/** The drawing's markup (without the outer <svg>), one frame, every boil variant; `variants: 1` for exports. */
export function codeMarkup(d: CodeData, f: CodeFrame, variants?: 1): string {
  const lay = codeLayout(d);
  const t = d.trace, states = t ? statesOf(t) : [];
  const k = t && f ? Math.min(f.step, t.steps.length - 1) : -1;
  const running = !!t && !!f && !f.done;
  const hot = new Set(t && f && !f.done ? changedAt(t, states, k) : []);
  const draw = () => {
    let s = text(lay.card.x, L.pad + L.titlePx, d.title, L.titlePx, "start", "currentColor");
    if (d.language) s += `<g opacity="0.6">${text(lay.card.x + Math.max(lay.card.w, textW(d.title, L.titlePx) + textW(d.language, L.tagPx) + 30), L.pad + L.titlePx - 2, d.language, L.tagPx, "end")}</g>`;
    s += rect(lay.card.x, lay.card.y, lay.card.w, lay.card.h, "none", DIAGRAM.stroke.thin);
    d.lines.forEach((l, i) => {
      const row = lay.lines[i]!, base = row.y + L.lineH * 0.72;
      if (!l.trim()) return;
      const num = `<g opacity="0.45">${text(row.x + L.gutter - 16, base, String(i + 1), L.numPx, "end")}</g>`;
      s += group(linePart(i), num + codeLine(lay.codeX, base, l));
    });
    for (const n of d.notes) {
      const row = lay.lines[n.line - 1]!;
      s += text(lay.noteX, row.y + L.lineH * 0.72, `← ${n.text}`, L.notePx, "start", CODE_INK.note);
    }
    if (!t) return s;
    if (running) {
      const row = lay.lines[t.steps[k]!.line - 1]!, mid = row.y + L.lineH / 2;
      s += group(NOW_PART, arrow(row.x - L.arrow, mid, row.x - 6, mid, DIAGRAM.stroke.normal, 11, CODE_INK.now) + rect(row.x + L.gutter - 8, row.y + 2, row.w - L.gutter + 2, L.lineH - 4, "none", DIAGRAM.stroke.thin, CODE_INK.now));
    }
    const p = lay.panel!;
    if (t.input) s += `<g opacity="0.7">${text(p.x, p.y + L.inputPx, `Runs with: ${t.input}`, L.inputPx, "start")}</g>`;
    const state = k >= 0 ? states[k]! : null;
    for (const v of lay.views) {
      // The name the code uses ("s.items"), on the code's grid so its dots show.
      s += codeLine(v.x, v.y - 10, v.view.label, L.labelPx);
      s += viewSvg(v.view, state?.[v.view.id] ?? { items: [], pairs: [], edges: [], marks: [] }, v.size, v.x, v.y, hot);
    }
    const c = lay.caption!;
    const words = running ? stepCaption(t, k) : f?.done ? doneCaption(t) : readyCaption(t);
    const capLines = wrapWords(words, L.capPx, c.w - 28);
    // The box stays; only its words are new each step (and write in), so the caption reads at once.
    s += rect(c.x, c.y, c.w, c.h, "none", DIAGRAM.stroke.thin, running ? CODE_INK.now : "currentColor");
    s += group(SAY_PART, capLines.map((ln, i) => text(c.x + 14, c.y + 12 + (i + 1) * L.capLineH - 8, ln, L.capPx, "start")).join(""));
    return s;
  };
  return variants === 1 ? draw() : boiled(draw);
}

/** A whole <svg> of one frame (what a freeform export, a sheet or a test reads). */
export function codeSvg(d: CodeData, f: CodeFrame, variants?: 1): { svg: string; w: number; h: number } {
  const { w, h } = codeLayout(d);
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${codeMarkup(d, f, variants)}</svg>`, w, h };
}

/** Line parts with their rows, for the board's list of parts (the model can point at, label or zoom to a line). */
export function codeParts(d: CodeData): { id: string; label: string; bbox: Rect }[] {
  const lay = codeLayout(d);
  return d.lines.flatMap((l, i) => (l.trim() ? [{ id: linePart(i), label: `line ${i + 1}: ${l.trim()}`.slice(0, 60), bbox: lay.lines[i]! }] : []));
}
