import { describe, expect, it, vi } from "vitest";
import { eraseOrdered, framed, NOTES, NOTHING, type Plan, type Step } from "@/board/plan";
import { BoardSession, SESSION, type TraceRequest, type BoardPort, type Clock, type DemoLook, type PortChange, type PortPlacement, type Removed, type SessionState, type ShapeMark } from "@/board/session";
import type { OpeningCues, OpeningLook } from "@/demo/opening";
import type { TeamCues, TeamDrawing } from "@/demo/team";
import { CLOSING, type ClosingCues } from "@/demo/closing";
import { OPENING } from "@/demo/opening";
import { MOTION } from "@/canvas/animation/motion";
import { itemKey, itemTitle, type BoardItem, type DecideContext, type DecideResult, type InkItem, type Item, type Target } from "@/board/types";
import { addedItems, EMPTY, fromOutline, fromTopics, type Roadmap } from "@/board/roadmap";
import { TRACE as TRACE_LIMITS, type CodeData, type RunControl, type Trace } from "@/board/trace";

const TRACE_SAID = TRACE_LIMITS.said;

const note = (text: string, style: "heading" | "text" = "text"): Item => ({ kind: "note", style, text });
const formula = (title: string): Item => ({ kind: "formula", tex: "F = m a", variables: [], title });
const plan = (sure: number, ...steps: Step[]): Plan => ({ heard: "", plan: "", sure, steps });
const draw = (sure: number, ...items: Item[]): Plan => plan(sure, ...items.map((item): Step => ({ do: "draw", item })));

function fakeClock() {
  let now = 1000;
  let id = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const clock: Clock = {
    now: () => now,
    setTimeout: (fn, ms) => { timers.set(++id, { at: now + ms, fn }); return id; },
    clearTimeout: (t) => void timers.delete(t as number),
  };
  const advance = async (ms: number) => {
    const end = now + ms;
    for (;;) {
      const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      timers.delete(next[0]);
      now = next[1].at;
      next[1].fn();
      await settle();
    }
    now = end;
  };
  return { clock, advance, pending: () => timers.size };
}

const settle = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

class FakeBoard implements BoardPort {
  /** Rows; an annotation is a row with `noteOn` (listed as `notes` on what it labels, never on its own). */
  list: (BoardItem & { item: Item; noteOn?: string; label?: string })[] = [];
  failNext = false;
  focused: unknown[] = [];
  revealed: string[][] = [];
  throwOn: string | null = null;
  private n = 0;
  focus(at: unknown) { this.focused.push(at); }
  reveal(ids: string[], force?: boolean) { this.revealed.push(force ? [...ids, "forced"] : ids); }
  /** Drawings listed as topic headings. */
  headings = new Set<string>();
  items() {
    const notesOn = (id: string) => this.list.filter((x) => x.noteOn === id).map((x) => x.label!);
    return this.list.filter((x) => !x.noteOn).map(({ id, kind, title, item, parts, inView, takeOf, take, copyOf, box, ends }) => ({ id, kind, title, key: itemKey(item), ...(this.headings.has(id) ? { heading: true } : {}), ...(parts ? { parts } : {}), ...(inView !== undefined ? { inView } : {}), ...(takeOf ? { takeOf, take } : {}), ...(copyOf ? { copyOf } : {}), ...(box ? { box } : {}), ...(ends ? { ends } : {}), ...(notesOn(id).length ? { notes: notesOn(id) } : {}), ...(this.traces.has(id) ? { runs: true } : {}) }));
  }
  /** Code drawings that have run, with their steps. */
  traces = new Map<string, Trace>();
  /** A run that fails to start (the steps don't fit the code). */
  failRun = false;
  codeOf(t: Target): CodeData | null {
    const row = this.list.find((x) => x.id === t.id);
    if (!row || row.item.kind !== "code") return null;
    const { title, language, lines, notes } = row.item;
    const trace = this.traces.get(t.id);
    return { title, language, lines, notes, ...(trace ? { trace } : {}) };
  }
  run(t: Target, trace: Trace) {
    if (this.failRun || !this.codeOf(t)) return false;
    this.traces.set(t.id, trace);
    this.list.find((x) => x.id === t.id)!.title += " (run)"; // the drawing grows: a changed row
    this.ops.push(`run ${t.id} ${trace.steps.length}`);
    return true;
  }
  /** Controls that change nothing (the run is at its end, say). */
  stuck = new Set<string>();
  control(t: Target, c: RunControl) {
    if (!this.traces.has(t.id) || this.stuck.has(c)) return false;
    this.ops.push(`control ${t.id} ${c}`);
    return true;
  }
  /** The speaker's own ink on screen (set by a test). */
  inkList: InkItem[] = [];
  ink() { return this.inkList.map((x) => { const notes = this.list.filter((r) => r.noteOn === x.id).map((r) => r.label!); return notes.length ? { ...x, notes } : x; }); }
  /** A label on a drawing or on the speaker's ink: a row that labels it; null when neither is there. */
  annotate(t: Target, label: string, spot?: string) {
    if (!this.inkList.some((x) => x.id === t.id) && !this.found(t)) return null;
    const id = `s${++this.n}`;
    this.list.push({ id, kind: "shape", title: `${label} on ${t.id}`, item: { kind: "shape", shape: "arrow", title: `note ${label}` }, noteOn: t.id, label });
    this.ops.push(`annotate ${t.id}${t.part ? "." + t.part : ""} ${label}${spot ? ` @${spot}` : ""}`);
    return id;
  }
  /** The visible board (for the callback's 25% rule). */
  viewRect = { x: 0, y: 0, w: 1000, h: 800 };
  view() { return this.viewRect; }
  /** A small copy beside `near`, marked as a copy of `of`; its box is 40% of the original's. */
  copy(of: Target, near: Target) {
    const row = this.list.find((x) => x.id === of.id);
    if (!row || !this.found(near)) return null;
    const id = this.create(row.item, { relation: "right_of", of: near }, { copyOf: of.id });
    if (!id) return null;
    const b = row.box, nb = this.list.find((x) => x.id === near.id)!.box;
    if (b && nb) this.list.find((x) => x.id === id)!.box = { x: nb.x + nb.w + 48, y: nb.y, w: b.w * 0.4, h: b.h * 0.4 };
    this.ops.push(`copy ${of.id} by ${near.id}`);
    return id;
  }
  slotFor() { return { x: 0, y: this.list.length * 100, w: 300, h: 80 }; }
  /** A redraw: the new row takes the old one's place in the list and its box; arrows to it are drawn again; null when it is gone. */
  replace(old: Target, item: Item) {
    const row = this.list.find((x) => x.id === old.id);
    if (!row || this.failKinds.has(item.kind)) return null;
    const arrows = this.list.filter((x) => x.ends?.includes(old.id));
    const removed = this.remove([old.id, ...arrows.map((a) => a.id)])!;
    const id = `s${++this.n}`;
    this.list.push({ id, kind: item.kind, title: itemTitle(item), item, ...(row.box ? { box: row.box } : {}) });
    const links = arrows.flatMap((a) => this.connect(...(a.ends!.map((e) => ({ id: e === old.id ? id : e })) as [Target, Target])) ?? []);
    this.ops.push(`replace ${old.id} with ${id}`);
    return { id, links, removed };
  }
  /** Kinds this board can't draw (a create of one fails). */
  failKinds = new Set<string>();
  /** The side freeSide answers (a take goes right of its original unless that is blocked). */
  side: "right_of" | "below" = "right_of";
  freeSide() { return this.side; }
  create(item: Item, at?: PortPlacement, mark?: ShapeMark) {
    if (this.failNext) { this.failNext = false; return null; }
    if (this.failKinds.has(item.kind)) return null;
    if (at && !this.found(at.of)) return null;
    if (this.throwOn && item.kind === "note" && item.text === this.throwOn) throw new Error("tldraw validation");
    const id = `s${++this.n}`;
    this.list.push({ id, kind: item.kind, title: itemTitle(item), item, ...(mark ?? {}) });
    if (at) this.placed.push({ id, at });
    return id;
  }
  ops: string[] = [];
  views = 0;
  missing = new Set<string>();
  placed: { id: string; at: PortPlacement }[] = [];
  /** Changed drawings (title edits), so snapshot/restore can be checked. */
  addTo(t: Target, nodes: { label: string }[]) {
    const row = this.list.find((x) => x.id === t.id);
    if (!row || this.missing.has(t.id)) return false;
    row.title = `${row.title} + ${nodes.map((n) => n.label).join(", ")}`;
    this.ops.push(`add_to ${t.id}`);
    return true;
  }
  /** Only "s1.node" style parts of a drawing whose title starts with "diagram" can be removed here. */
  removePart(t: Target) {
    const row = this.list.find((x) => x.id === t.id);
    if (!row || !row.title.startsWith("diagram")) return false;
    this.ops.push(`remove ${t.id}.${t.part}`);
    return true;
  }
  /** The board can't draw arrows right now (connect fails). */
  noLinks = false;
  connect(from: Target, to: Target, label?: string, style?: "or") {
    if (this.noLinks || !this.found(from) || !this.found(to)) return null;
    const id = this.create({ kind: "shape", shape: "arrow", title: `${from.id}->${to.id}${label ? ` ${label}` : ""}${style ? ` (${style})` : ""}` })!;
    this.list.find((x) => x.id === id)!.ends = [from.id, to.id];
    return id;
  }
  change(t: Target, c: PortChange) {
    const row = this.list.find((x) => x.id === t.id);
    if (!row || this.missing.has(t.id)) return false;
    if (c.label) row.title = c.label;
    this.ops.push(`change ${t.id}${t.part ? "." + t.part : ""} ${JSON.stringify(c)}`);
    return true;
  }
  animate(t: Target, motion: string) { this.ops.push(`${motion === "point" ? "highlight" : motion} ${t.id}${t.part ? "." + t.part : ""}`); return this.found(t); }
  snapshot(ids: string[]) {
    const rows = this.list.filter((x) => ids.includes(x.id));
    return rows.length ? ({ ids: rows.map((x) => x.id), before: rows.map((x) => ({ ...x })) } as unknown as Removed) : null;
  }
  /** Only the rows that differ from the snapshot now (the fake models a drawing by its row). */
  trim(r: Removed) {
    const before = (r as unknown as { before: (BoardItem & { item: Item })[] }).before.filter((b) => {
      const now = this.list.find((x) => x.id === b.id);
      return now && JSON.stringify(now) !== JSON.stringify(b);
    });
    return before.length ? ({ ids: before.map((x) => x.id), before } as unknown as Removed) : null;
  }
  nameOf(t: Target) { return t.part ?? this.list.find((x) => x.id === t.id)?.title ?? ""; }
  private take(rows: (BoardItem & { item: Item })[]): Removed | null {
    if (!rows.length) return null;
    this.list = this.list.filter((x) => !rows.includes(x));
    return { ids: rows.map((x) => x.id), rows } as Removed;
  }
  remove(ids: string[]) { return this.take(this.list.filter((x) => ids.includes(x.id))); }
  clear() { return this.take([...this.list]); }
  restore(r: Removed) {
    const x = r as unknown as { rows?: (BoardItem & { item: Item })[]; before?: (BoardItem & { item: Item })[] };
    if (x.rows) this.list.push(...x.rows);
    for (const b of x.before ?? []) { const row = this.list.find((y) => y.id === b.id); if (row) Object.assign(row, b); }
  }
  camera(op: "zoom_in" | "zoom_out" | "zoom_fit" | "back") {
    if (op === "back") { if (!this.views) return false; this.views--; }
    else this.views++;
    this.ops.push(op);
    return true;
  }
  private found(t: Target) { return this.list.some((x) => x.id === t.id) && !this.missing.has(t.id); }
  zoomTo(t: Target) { this.ops.push(`zoom_to ${t.id}${t.part ? "." + t.part : ""}`); return this.found(t); }
  /** The opening: drawn the first time, then the same row takes each next step (the real board morphs it). */
  open(look: OpeningLook, at?: PortPlacement) {
    const kind = look.stage === "cta" || look.stage === "end" ? "closing" : "opening";
    const row = this.list.find((x) => x.kind === kind);
    this.ops.push(`open ${look.stage}${at ? ` ${at.relation} ${at.of.id}` : ""}`);
    if (!row) return this.create({ kind, look }, at);
    Object.assign(row, { title: look.text, item: { kind, look } });
    return row.id;
  }
  /** The recap row: logged with the drawings it pictures. */
  recap(picks: { id: string; title: string }[]) {
    this.ops.push(`recap ${picks.map((p) => `${p.id}:${p.title}`).join(", ")}`);
    return this.create({ kind: "recap", titles: picks.map((p) => p.title) });
  }
  /** The team: drawn the first time, then the same row is the whole team named so far. */
  team(t: TeamDrawing) {
    const row = this.list.find((x) => x.kind === "team");
    this.ops.push(`team ${t.members.map((m) => m.name).join(", ")}`);
    if (!row) {
      const id = this.create({ kind: "team", team: t });
      if (id) this.list.find((x) => x.id === id)!.parts = t.members.map((m, i) => ({ id: `member:${i}`, label: m.name }));
      return id;
    }
    Object.assign(row, { item: { kind: "team", team: t }, parts: t.members.map((m, i) => ({ id: `member:${i}`, label: m.name })) });
    return row.id;
  }
  /** Background motion: logged with its colour; `still` plays the board under reduced motion (nothing moves). */
  still = false;
  ambient(t: Target, kind: string, color?: string) {
    if (this.still || !this.found(t)) return false;
    this.ops.push(`${kind} ${t.id}${t.part ? "." + t.part : ""}${color ? " " + color : ""}`);
    return true;
  }

  titles() { return this.list.map((x) => x.title); }
}

function rig(answers: (DecideResult | ((ctx: DecideContext) => DecideResult | Promise<DecideResult>))[] = []) {
  const c = fakeClock();
  const board = new FakeBoard();
  const calls: DecideContext[] = [];
  const decide = vi.fn(async (ctx: DecideContext) => {
    calls.push(ctx);
    const a: DecideResult | ((ctx: DecideContext) => DecideResult | Promise<DecideResult>) = answers.shift() ?? { ok: true, plan: NOTHING, ms: 0 };
    return typeof a === "function" ? a(ctx) : a;
  });
  const s = new BoardSession({ decide, board, clock: c.clock });
  const states: SessionState[] = [];
  s.subscribe((x) => states.push(x));
  return { s, board, calls, decide, states, ...c };
}
const ok = (p: Plan): DecideResult => ({ ok: true, plan: p, ms: 10 });

describe("BoardSession: deciding", () => {
  it("a finished sentence draws at commit confidence, with recent context and the board", async () => {
    const r = rig([ok(draw(0.9, note("Newton's Second Law", "heading")))]);
    r.s.onFinal("Today we will learn Newton's second law.", true);
    await settle();
    expect(r.calls[0]).toEqual({ recent: "Today we will learn Newton's second law.", fresh: "Today we will learn Newton's second law.", board: [] });
    expect(r.board.titles()).toEqual(["Newton's Second Law"]);
    expect(r.states.find((x) => x.thinking)?.thinkingAt).toEqual({ x: 0, y: 0 }); // pen mark where it will go
    expect(r.s.state).toMatchObject({ thinking: false, thinkingAt: null });
  });

  it("ignores empty finals, low confidence and none", async () => {
    const r = rig([ok(draw(0.3, note("x"))), ok(NOTHING)]);
    r.s.onFinal("   ", true);
    expect(r.decide).not.toHaveBeenCalled();
    r.s.onFinal("one.", true);
    await settle();
    r.s.onFinal("two.", true);
    await settle();
    expect(r.board.list).toHaveLength(0);
  });

  it("mid-sentence finals wait for the sentence end, interim speech pushes the quiet-flush back", async () => {
    const r = rig();
    r.s.onFinal("The net force on an object", false);
    await r.advance(SESSION.flushMs - 1);
    r.s.onSpeech();
    await r.advance(SESSION.flushMs - 1);
    expect(r.decide).not.toHaveBeenCalled();
    r.s.onFinal("equals mass times acceleration.", true);
    await settle();
    expect(r.calls[0]!.fresh).toBe("The net force on an object equals mass times acceleration.");
  });

  it("quiet after a mid-sentence final decides it after flushMs; onSpeech with no flush pending is a no-op", async () => {
    const r = rig();
    r.s.onSpeech();
    r.s.onFinal("so the block", false);
    await r.advance(SESSION.flushMs);
    expect(r.calls[0]!.fresh).toBe("so the block");
  });

  it("after interim speech, the rescheduled flush still decides once the teacher goes quiet", async () => {
    const r = rig();
    r.s.onFinal("so the block", false);
    await r.advance(SESSION.flushMs - 100);
    r.s.onSpeech();
    await r.advance(SESSION.flushMs);
    expect(r.calls.map((c) => c.fresh)).toEqual(["so the block"]);
  });

  it("UtteranceEnd decides what is pending, and nothing when nothing is", async () => {
    const r = rig();
    r.s.onUtteranceEnd();
    expect(r.decide).not.toHaveBeenCalled();
    r.s.onFinal("so the block", false);
    r.s.onUtteranceEnd();
    await settle();
    expect(r.decide).toHaveBeenCalledTimes(1);
  });

  it("speech during a call is merged into one next call; every sentence decided exactly once", async () => {
    let release: (v: DecideResult) => void = () => undefined;
    const r = rig([() => new Promise<DecideResult>((res) => (release = res)), ok(draw(0.9, formula("F = ma")))]);
    r.s.onFinal("First.", true);
    await settle();
    r.s.onFinal("Second.", true);
    r.s.onFinal("Third", false);
    r.s.onFinal("part.", true);
    release(ok(NOTHING));
    await settle();
    expect(r.calls.map((c) => c.fresh)).toEqual(["First.", "Second. Third part."]);
  });

  it("a long run-on sentence is decided while they keep talking, not only at the full stop", async () => {
    const r = rig([ok(draw(0.9, note("Heart pumps blood")))]);
    r.s.onFinal("so the heart is a muscle and it", false);
    r.s.onSpeech("pumps");
    expect(r.decide).not.toHaveBeenCalled(); // 8 words: still waiting
    r.s.onFinal("pumps blood through", false); // 11 words waiting
    await settle();
    expect(r.calls.map((c) => c.fresh)).toEqual(["so the heart is a muscle and it pumps blood through"]);
    expect(r.board.titles()).toEqual(["Heart pumps blood"]);
    r.s.onFinal("the arteries.", true); // drew already: only the new words go next
    await settle();
    expect(r.calls[1]!.fresh).toBe("the arteries.");
  });

  it("\"another circle\" draws a second circle; the same circle said again without asking for another is a repeat", async () => {
    const circle: Item = { kind: "shape", shape: "circle", title: "circle" };
    const r = rig([ok(draw(0.9, circle)), ok(draw(0.9, circle)), ok(draw(0.9, circle)), ok(draw(0.9, circle))]);
    for (const t of ["Draw a circle.", "Now draw another circle.", "And one more circle.", "This circle is the sun."]) { r.s.onFinal(t, true); await settle(); }
    expect(r.board.titles()).toEqual(["circle", "circle", "circle"]);
    expect(r.s.state.activity?.did).toEqual([{ k: "repeat" }]);
  });

  it("\"another\" only lets a plain shape be drawn twice: a formula or heading said again is still a repeat", async () => {
    const r = rig([ok(draw(0.9, formula("Newton's second law"))), ok(draw(0.9, formula("Newton's second law")))]);
    for (const t of ["F equals m a.", "Here is another way to see Newton's second law."]) { r.s.onFinal(t, true); await settle(); }
    expect(r.board.titles()).toEqual(["Newton's second law"]);
    expect(r.s.state.activity?.did).toEqual([{ k: "repeat" }]);
  });

  it("half a sentence whose only step was a guessed erase is still held and decided again with the rest", async () => {
    const r = rig([ok(plan(0.6, { do: "erase", what: "all" })), ok(NOTHING)]);
    r.s.onFinal("okay so now we will clear away the old example and then", false);
    await settle();
    expect(r.s.state.activity?.did).toEqual([{ k: "unsure" }]);
    r.s.onFinal("draw the new one.", true);
    await settle();
    expect(r.calls[1]!.fresh).toBe("okay so now we will clear away the old example and then draw the new one.");
  });

  it("half a sentence that drew nothing is sent again with the rest, so a split thought is seen whole", async () => {
    const r = rig([ok(NOTHING), ok(draw(0.9, formula("Speed")))]);
    r.s.onFinal("and the speed of the car is the distance it covers", false);
    await settle();
    expect(r.calls[0]!.fresh).toBe("and the speed of the car is the distance it covers");
    r.s.onFinal("divided by the time.", true);
    await settle();
    expect(r.calls[1]!.fresh).toBe("and the speed of the car is the distance it covers divided by the time.");
    expect(r.board.titles()).toEqual(["Speed"]);
    r.s.onFinal("Next.", true); // held words were used up by the full sentence
    await settle();
    expect(r.calls[2]!.fresh).toBe("Next.");
  });

  it("an unsure answer to half a sentence counts as nothing drawn; a drawing ends the hold", async () => {
    const r = rig([ok(draw(0.3, note("x"))), ok(draw(0.6, note("Maybe"))), ok(NOTHING)]);
    r.s.onFinal("one two three four five six seven eight nine ten", false);
    await settle();
    expect(r.s.state.activity?.did).toEqual([{ k: "unsure" }]);
    r.s.onFinal("eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty", false);
    await settle();
    expect(r.calls[1]!.fresh).toBe("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty");
    expect(r.calls[1]!.unfinished).toBe(true);
    expect(r.board.titles()).toEqual(["Maybe"]);
    r.s.onFinal("end.", true);
    await settle();
    expect(r.calls[2]).toMatchObject({ fresh: "end." });
    expect(r.calls[2]!.unfinished).toBeUndefined();
  });
  it("speech that piles up during a call is decided straight after it, even mid-sentence", async () => {
    let release: (v: DecideResult) => void = () => undefined;
    const r = rig([() => new Promise<DecideResult>((res) => (release = res)), ok(draw(0.9, note("B")))]);
    r.s.onFinal("First.", true);
    await settle();
    r.s.onFinal("and then the water evaporates from the sea and rises", false); // 10 words, call still running
    expect(r.decide).toHaveBeenCalledTimes(1);
    release(ok(NOTHING));
    await settle();
    expect(r.calls.map((c) => c.fresh)).toEqual(["First.", "and then the water evaporates from the sea and rises"]);
    // A short tail during a call waits for its sentence end as before.
    r.s.onFinal("as vapour", false);
    await settle();
    expect(r.decide).toHaveBeenCalledTimes(2);
  });

  it("a busy AI on half a sentence keeps the words once (carried, not also held)", async () => {
    const r = rig([{ ok: false, error: "busy" }, ok(NOTHING)]);
    r.s.onFinal("one two three four five six seven eight nine ten", false);
    await settle();
    r.s.onFinal("eleven.", true);
    await settle();
    expect(r.calls[1]!.fresh).toBe("one two three four five six seven eight nine ten eleven.");
  });

  it("an order right after half a sentence was decided is speech, not an order (camera orders excepted)", async () => {
    const r = rig();
    r.s.onFinal("and once we are done with this one we can just", false);
    await settle();
    expect(r.decide).toHaveBeenCalledTimes(1);
    r.s.onFinal("erase the board.", true);
    await settle();
    expect(r.board.ops).toEqual([]);
    expect(r.calls[1]!.fresh).toBe("and once we are done with this one we can just erase the board.");
  });

  it("a mid-sentence final arriving during a call is held until the sentence ends", async () => {
    let release: (v: DecideResult) => void = () => undefined;
    const r = rig([() => new Promise<DecideResult>((res) => (release = res))]);
    r.s.onFinal("First.", true);
    await settle();
    r.s.onFinal("The net force", false);
    release(ok(NOTHING));
    await settle();
    expect(r.decide).toHaveBeenCalledTimes(1);
    r.s.onFinal("is mass times acceleration.", true);
    await settle();
    expect(r.calls[1]!.fresh).toBe("The net force is mass times acceleration.");
  });

  it("RECENT is the last 30 s (at most 1500 chars); older speech goes to EARLIER; the board list is the newest 20, with parts for the newest 8", async () => {
    const r = rig();
    for (let i = 0; i < 25; i++) r.board.create(note(`item ${i}`));
    for (const row of r.board.list) row.parts = [{ id: "p", label: "part" }];
    r.s.onFinal("Today we learn the water cycle.", true);
    await settle();
    expect(r.calls.at(-1)!.earlier).toBeUndefined(); // nothing older yet
    await r.advance(SESSION.recentMs + 1);
    r.s.onFinal("x".repeat(SESSION.recentChars + 50) + ".", true);
    await settle();
    const last = r.calls.at(-1)!;
    expect(last.recent).not.toContain("water cycle");
    expect(last.recent.length).toBe(SESSION.recentChars);
    expect(last.earlier).toBe("Today we learn the water cycle.");
    expect(last.board.map((b) => b.title)).toEqual(Array.from({ length: 20 }, (_, i) => `item ${i + 5}`));
    expect(last.board.map((b) => !!b.parts)).toEqual([...Array(12).fill(false), ...Array(8).fill(true)]);
    // What is older than those 20 goes as OLDER: title and kind only, oldest first.
    expect(last.older).toEqual(Array.from({ length: 5 }, (_, i) => ({ id: `s${i + 1}`, kind: "note", title: `item ${i}` })));
  });

  it("OLDER holds at most the newest 60 older drawings, titles cut to fit, headings marked; none when the board is small", async () => {
    const r = rig();
    for (let i = 0; i < 90; i++) r.board.create(note(`item ${i}`));
    r.s.onFinal("go on.", true);
    await settle();
    const older = r.calls[0]!.older!;
    expect(older).toHaveLength(SESSION.olderItems);
    expect(older[0]!.title).toBe("item 10");
    const r2 = rig();
    r2.board.create(note("one"));
    r2.s.onFinal("go on.", true);
    await settle();
    expect(r2.calls[0]!.older).toBeUndefined();
    // A heading among them keeps its mark, and a long title is cut.
    const r3 = rig();
    for (let i = 0; i < 25; i++) r3.board.create(note(i === 0 ? `Topic ${"y".repeat(100)}` : `item ${i}`, i === 0 ? "heading" : "text"));
    r3.board.headings.add("s1");
    r3.s.onFinal("go on.", true);
    await settle();
    expect(r3.calls[0]!.older![0]).toEqual({ id: "s1", kind: "note", title: `Topic ${"y".repeat(74)}`, heading: true });
  });

  it("a topic heading is looked up once in the background; its notes go with every later request; a new topic replaces them; never in a demo", async () => {
    const notes = (topic: string) => ({ topic, things: [{ label: "Sun", icon: "sun" }, { label: "Sea" }], links: [], order: [], sources: [] });
    let answer: (n: ReturnType<typeof notes> | null) => void = () => undefined;
    const research = vi.fn((topic: string) => new Promise<ReturnType<typeof notes> | null>((res) => { answer = res; void topic; }));
    const c = fakeClock();
    const board = new FakeBoard();
    const calls: DecideContext[] = [];
    const answers = [ok(draw(0.9, note("The water cycle", "heading"))), ok(draw(0.9, note("The Water Cycle", "heading"))), ok(NOTHING), ok(draw(0.9, note("Volcanoes", "heading"))), ok(NOTHING), ok(draw(0.9, note("Pack topic", "heading")))];
    const s = new BoardSession({ decide: async (ctx) => { calls.push(ctx); return answers.shift()!; }, research, board, clock: c.clock });
    s.onFinal("Today we learn the water cycle.", true);
    await settle();
    expect(research).toHaveBeenCalledWith("The water cycle");
    expect(calls[0]!.notes).toBeUndefined();
    s.onFinal("The water cycle again.", true); // same topic, other spelling: not looked up twice
    await settle();
    expect(research).toHaveBeenCalledTimes(1);
    answer(notes("The water cycle"));
    await settle();
    s.onFinal("The sun heats the sea.", true);
    await settle();
    expect(calls[2]!.notes).toBe("The water cycle: Sun [sun], Sea");
    s.onFinal("Now, volcanoes.", true); // a new topic: the old notes go at once, the new ones come later (or never)
    await settle();
    expect(research).toHaveBeenLastCalledWith("Volcanoes");
    answer(null);
    await settle();
    s.onFinal("Lava comes out.", true);
    await settle();
    expect(calls[4]!.notes).toBeUndefined();
    s.setPack("chalkify");
    s.onFinal("Pack topic.", true);
    await settle();
    expect(research).toHaveBeenCalledTimes(2); // a demo has its pack: no web research
  });

  it("notes from setup (the teacher's own material) go with every request and are never replaced by a lookup", async () => {
    const research = vi.fn(async () => ({ topic: "x", things: [{ label: "A" }, { label: "B" }], links: [], order: [], sources: [] }));
    const r = rig([ok(draw(0.9, note("Volcanoes", "heading")))]);
    const s = new BoardSession({ decide: r.decide, research, board: r.board, clock: r.clock });
    s.setNotes("The water cycle", "The water cycle: Sun, Sea\naudience: Year 7 (draw and label for them)" + "x".repeat(2000));
    s.onFinal("Now, volcanoes.", true);
    await settle();
    s.onFinal("Lava comes out.", true);
    await settle();
    expect(research).not.toHaveBeenCalled();
    expect(r.calls.map((c) => c.notes!.slice(0, 40))).toEqual(["The water cycle: Sun, Sea\naudience: Year", "The water cycle: Sun, Sea\naudience: Year"]);
    expect(r.calls[0]!.notes).toHaveLength(1500);
  });

  it("a failed or late lookup changes nothing; a board without research never looks anything up", async () => {
    const research = vi.fn(async () => { throw new Error("offline"); });
    const s = new BoardSession({ decide: async () => ok(draw(0.9, note("Forces", "heading"))), research, board: new FakeBoard(), clock: fakeClock().clock });
    s.onFinal("Today, forces.", true);
    await settle();
    expect(research).toHaveBeenCalledTimes(1);
    const r = rig([ok(draw(0.9, note("Forces", "heading"))), ok(NOTHING)]);
    r.s.onFinal("Today, forces.", true);
    await settle();
    r.s.onFinal("Push and pull.", true);
    await settle();
    expect(r.calls[1]!.notes).toBeUndefined();
  });

  it("a board running a Demo Pack names it in every request; without one, no pack is sent", async () => {
    const r = rig();
    r.s.onFinal("hello there.", true);
    await settle();
    expect(r.calls[0]!.pack).toBeUndefined();
    r.s.setPack("chalkify");
    r.s.onFinal("this is chalkify.", true);
    await settle();
    expect(r.calls[1]!.pack).toBe("chalkify");
    r.s.setPack(null);
    r.s.onFinal("bye.", true);
    await settle();
    expect(r.calls[2]!.pack).toBeUndefined();
  });

  it("a long session sends EARLIER as its opening and its latest part, never more", async () => {
    const r = rig();
    r.s.onFinal("Today we learn the water cycle.", true);
    await settle();
    // Long enough that the session also drops the middle it can never send again.
    for (let i = 0; i < 160; i++) {
      await r.advance(SESSION.recentMs + 1);
      r.s.onFinal(`sentence number ${i} about evaporation and clouds and rain.`, true);
      await settle();
    }
    const e = r.calls.at(-1)!.earlier!;
    expect(e.startsWith("Today we learn the water cycle.")).toBe(true);
    expect(e).toContain("sentence number 158");
    expect(e).toContain(" … ");
    expect(e.length).toBeLessThanOrEqual(SESSION.earlierHead + SESSION.earlierTail + 3);
  });

  it("draws several items from one decision in order", async () => {
    const r = rig([ok(draw(0.95, formula("F = ma"), { kind: "component", component: "cmp_free_body_block", version: "1.0.0", params: {}, title: "Block on incline" }))]);
    r.s.onFinal("F equals m a. Picture a block on an incline.", true);
    await settle();
    expect(r.board.titles()).toEqual(["F = ma", "Block on incline"]);
  });

  it("skips duplicates of the same kind and name, but not a different kind with the same name", async () => {
    const r = rig([ok(draw(0.9, note("Newton's Second Law", "heading"))), ok(draw(0.9, note("newtons second law!"), formula("Newton's Second Law")))]);
    r.s.onFinal("Today, Newton's second law.", true);
    await settle();
    r.s.onFinal("Newton's second law is F equals m a.", true);
    await settle();
    expect(r.board.list.map((x) => x.kind)).toEqual(["note", "formula"]);
    const again = rig([ok(draw(0.9, note("Forces"))), ok(draw(0.9, note("forces")))]);
    again.s.onFinal("forces.", true);
    await settle();
    again.s.onFinal("forces again.", true);
    await settle();
    expect(again.board.list).toHaveLength(1); // only duplicates: nothing drawn
    expect(again.s.state.activity?.did).toEqual([{ k: "repeat" }]);
  });

  it("frames everything one decision drew with a single camera move", async () => {
    const r = rig([ok(draw(0.95, formula("F = ma"), note("Block on incline")))]);
    r.s.onFinal("F equals m a. Picture a block.", true);
    await settle();
    expect(r.board.revealed).toEqual([["s1", "s2"]]);
  });

  it("a drawing that throws never wedges the session: the others still draw and the next sentence is decided", async () => {
    const r = rig([ok(draw(0.95, note("boom"), note("fine"))), ok(draw(0.95, note("next")))]);
    r.board.throwOn = "boom";
    r.s.onFinal("one.", true);
    await settle();
    expect(r.board.titles()).toEqual(["fine"]);
    expect(r.s.state.activity?.did).toEqual([{ k: "failed" }, { k: "drew", what: "fine" }]);
    expect(r.s.state.thinking).toBe(false);
    r.s.onFinal("two.", true);
    await settle();
    expect(r.board.titles()).toEqual(["fine", "next"]);
  });

  it("a pen-mark lookup that throws never stops the drawing", async () => {
    const r = rig([ok(draw(0.95, note("B")))]);
    r.board.slotFor = () => { throw new Error("layout"); };
    r.s.onFinal("b.", true);
    await settle();
    expect(r.states.find((x) => x.thinking)?.thinkingAt).toBeNull();
    expect(r.board.titles()).toEqual(["B"]);
  });
  it("nothing drawn means no camera move", async () => {
    const r = rig([ok(draw(0.95, note("x")))]);
    r.board.failNext = true;
    r.s.onFinal("x.", true);
    await settle();
    expect(r.board.revealed).toEqual([]);
  });

  it("the same formula under a different name is a duplicate; a heading never blocks the formula under it", async () => {
    const speed = (title: string): Item => ({ kind: "formula", tex: "v = \\frac{d}{t}", variables: [], title });
    const r = rig([ok(draw(0.9, note("Speed", "heading"))), ok(draw(0.9, speed("Speed"))), ok(draw(0.9, speed("Speed formula")))]);
    for (const t of ["Today, speed.", "Speed is distance over time.", "Again, distance over time."]) { r.s.onFinal(t, true); await settle(); }
    expect(r.board.list.map((x) => x.kind)).toEqual(["note", "formula"]);
  });

  it("a failed create is reported in the activity line", async () => {
    const r = rig([ok(draw(0.9, note("x")))]);
    r.board.failNext = true;
    r.s.onFinal("x.", true);
    await settle();
    expect(r.s.state.activity).toEqual({ id: 1, said: "x.", did: [{ k: "failed" }] });
  });
});

describe("BoardSession: AI busy or failing", () => {
  it("busy: notice, then the same words are tried again after retryMs when no new speech comes", async () => {
    const r = rig([{ ok: false, error: "busy" }, ok(draw(0.9, note("Photosynthesis", "heading")))]);
    r.s.onFinal("Today, photosynthesis.", true);
    await settle();
    expect(r.s.state.notice).toBe("ai_busy");
    await r.advance(SESSION.retryMs);
    expect(r.calls.map((c) => c.fresh)).toEqual(["Today, photosynthesis.", "Today, photosynthesis."]);
    expect(r.board.titles()).toEqual(["Photosynthesis"]);
  });

  it("busy then new speech: the carried words go with the next sentence; the retry timer stands down", async () => {
    const r = rig([{ ok: false, error: "limited" }]);
    r.s.onFinal("A.", true);
    await settle();
    r.s.onFinal("B", false); // pending, not ready: the retry must not fire mid-sentence
    await r.advance(SESSION.retryMs);
    expect(r.decide).toHaveBeenCalledTimes(1);
    r.s.onFinal("C.", true);
    await settle();
    expect(r.calls[1]!.fresh).toBe("A. B C.");
  });

  it("busy while finished speech already waits: goes again at once with both", async () => {
    let release: (v: DecideResult) => void = () => undefined;
    const r = rig([() => new Promise<DecideResult>((res) => (release = res))]);
    r.s.onFinal("A.", true);
    await settle();
    r.s.onFinal("B.", true);
    release({ ok: false, error: "busy" });
    await settle();
    expect(r.calls.map((c) => c.fresh)).toEqual(["A.", "A. B."]);
  });

  it("gives up on words after maxCarries failed retries (no growing backlog)", async () => {
    const r = rig(Array.from({ length: 10 }, () => ({ ok: false as const, error: "busy" as const })));
    r.s.onFinal("A.", true);
    await settle();
    await r.advance(SESSION.retryMs * 10);
    expect(r.decide).toHaveBeenCalledTimes(1 + SESSION.maxCarries);
    r.s.onFinal("B.", true);
    await settle();
    expect(r.calls.at(-1)!.fresh).toBe("B.");
  });

  it("daily quota: says so once and drops the line, no retries", async () => {
    const r = rig([{ ok: false, error: "quota" }]);
    r.s.onFinal("A.", true);
    await settle();
    expect(r.s.state.notice).toBe("ai_quota");
    await r.advance(SESSION.retryMs * 3);
    expect(r.decide).toHaveBeenCalledTimes(1);
    r.s.onFinal("B.", true);
    await settle();
    expect(r.calls.at(-1)!.fresh).toBe("B.");
  });

  it("failed and thrown calls show 'ai_failed'; a success resets the carry budget", async () => {
    const r = rig([{ ok: false, error: "failed" }, () => { throw new Error("network"); }, ok(NOTHING)]);
    r.s.onFinal("A.", true);
    await settle();
    expect(r.s.state.notice).toBe("ai_failed");
    await r.advance(SESSION.retryMs);
    expect(r.s.state.notice).toBe("ai_failed");
    expect(r.s.state.noticeId).toBe(2); // same notice twice still bumps
  });
});

describe("BoardSession: undo", () => {
  it("undo removes the newest AI drawing still on the board, skipping ones already gone", async () => {
    const r = rig([ok(draw(0.9, note("A"), note("B")))]);
    r.s.onFinal("a b.", true);
    await settle();
    r.board.remove(["s2"]); // teacher erased B by hand
    expect(r.s.undo()).toBe(true);
    expect(r.board.list).toHaveLength(0);
    expect(r.s.state.notice).toBe("undone");
    expect(r.s.undo()).toBe(false);
    expect(r.s.state.notice).toBe("nothing_to_undo");
  });

  it("an undo from the AI takes back the last step; an unsure one does nothing", async () => {
    const last: Step = { do: "erase", what: "last" };
    const r = rig([ok(draw(0.9, note("A"))), ok(plan(0.4, last)), ok(plan(0.9, last))]);
    for (const t of ["a.", "hmm maybe take away what you just drew?", "yes, take away what you just drew."]) { r.s.onFinal(t, true); await settle(); }
    expect(r.board.list).toHaveLength(0);
    expect(r.s.state.activity?.did).toEqual([{ k: "undid" }]);
    expect(r.decide).toHaveBeenCalledTimes(3);
  });
  it("drawings already on the board at start (reload) can be undone", () => {
    const c = fakeClock();
    const board = new FakeBoard();
    board.create(note("from before"));
    const s = new BoardSession({ decide: vi.fn(), board, clock: c.clock });
    expect(s.undo()).toBe(true);
  });

  it("dispose clears timers and listeners; unsubscribe works", async () => {
    const r = rig([ok(draw(0.7, note("A")))]);
    const seen: SessionState[] = [];
    const off = r.s.subscribe((x) => seen.push(x));
    off();
    r.s.onFinal("a.", true);
    await settle();
    r.s.onFinal("b", false);
    expect(seen).toHaveLength(0);
    r.s.dispose();
    expect(r.pending()).toBe(0);
  });
});

const cmd = plan;

describe("BoardSession: orders to the board", () => {
  it("a short order runs from the final without calling the model", async () => {
    const r = rig([ok(draw(0.9, note("A")))]);
    r.s.onFinal("a.", true);
    await settle();
    r.s.onFinal("Okay, zoom in please.", true);
    r.s.onFinal("Zoom out.", true);
    r.s.onFinal("Show everything.", true);
    expect(r.board.ops).toEqual(["zoom_in", "zoom_out", "zoom_fit"]);
    expect(r.decide).toHaveBeenCalledTimes(1);
  });

  it("erase the board clears everything as one undoable step; undo brings it back", async () => {
    const r = rig([ok(draw(0.9, note("A"), note("B")))]);
    r.s.onFinal("a b.", true);
    await settle();
    r.s.onFinal("Erase the board.", true);
    expect(r.board.list).toHaveLength(0);
    expect(r.s.state.notice).toBe("cleared");
    r.s.onFinal("Undo.", true);
    expect(r.board.titles()).toEqual(["A", "B"]);
    expect(r.s.state.notice).toBe("undone");
    r.s.onFinal("Undo.", true);
    expect(r.board.list).toHaveLength(0); // then the drawing step itself
    r.s.onFinal("Clear the board.", true);
    expect(r.s.state.notice).toBe("nothing_to_undo"); // already empty: nothing to clear
    expect(r.decide).toHaveBeenCalledTimes(1);
  });

  it("teaching speech with order words goes to the model, not the grammar", async () => {
    const r = rig();
    r.s.onFinal("Now we erase the error term from both sides.", true);
    await settle();
    expect(r.decide).toHaveBeenCalledTimes(1);
    expect(r.board.ops).toEqual([]);
  });

  it("a camera order seen in two interims runs at once, and its final does not run it again", () => {
    const r = rig();
    r.s.onSpeech("zoom");
    r.s.onSpeech("zoom in");
    expect(r.board.ops).toEqual([]); // one sighting is not enough: interim text can still change
    r.s.onSpeech("zoom in");
    r.s.onSpeech("zoom in");
    expect(r.board.ops).toEqual(["zoom_in"]);
    r.s.onFinal("Zoom in.", true);
    expect(r.board.ops).toEqual(["zoom_in"]);
    r.s.onFinal("Zoom in.", true); // a new utterance runs again
    expect(r.board.ops).toEqual(["zoom_in", "zoom_in"]);
  });

  it("an order-like final that ends an unfinished sentence is speech, not an order (camera orders excepted)", async () => {
    const r = rig([ok(draw(0.9, note("A")))]);
    r.s.onFinal("a.", true);
    await settle();
    r.s.onFinal("and if it doesn't work we just", false);
    r.s.onFinal("erase the board.", true);
    await settle();
    expect(r.board.list).toHaveLength(1);
    expect(r.calls.at(-1)!.fresh).toBe("and if it doesn't work we just erase the board.");
    r.s.onFinal("so let me", false);
    r.s.onFinal("zoom in.", true);
    expect(r.board.ops).toEqual(["zoom_in"]);
  });

  it("destructive orders never run from interims", () => {
    const r = rig();
    r.s.onSpeech("erase the board");
    r.s.onSpeech("erase the board");
    expect(r.board.ops).toEqual([]);
  });

  it("go back after a camera order returns to the previous view; otherwise it undoes", async () => {
    const r = rig([ok(draw(0.9, note("A")))]);
    r.s.onFinal("a.", true);
    await settle();
    r.s.onFinal("Zoom in.", true);
    r.s.onFinal("Go back.", true);
    expect(r.board.ops).toEqual(["zoom_in", "back"]);
    expect(r.board.list).toHaveLength(1);
    r.s.onFinal("Go back.", true); // no camera order since: take back the drawing
    expect(r.board.list).toHaveLength(0);
  });

  it("go back with no saved view undoes", async () => {
    const r = rig([ok(draw(0.9, note("A")))]);
    r.s.onFinal("a.", true);
    await settle();
    r.board.camera = () => false;
    r.s.onFinal("Zoom in.", true);
    r.s.onFinal("Go back.", true);
    expect(r.board.list).toHaveLength(0);
  });

  it("AI orders: point at a part, zoom to a drawing, bigger and smaller, remove (undoable)", async () => {
    const t: Target = { id: "s1", part: "root" };
    const r = rig([
      ok(draw(0.9, note("Tree"))),
      ok(cmd(0.9, { do: "animate", target: t, motion: "point" }, { do: "camera", op: "zoom_to", target: { id: "s1" } })),
      ok(cmd(0.9, { do: "change", target: { id: "s1" }, size: "bigger" }, { do: "change", target: { id: "s1" }, size: "smaller" })),
      ok(cmd(0.9, { do: "erase", what: "it", target: { id: "s1" } })),
    ]);
    for (const x of ["tree.", "point out the root.", "bigger then smaller.", "remove the tree."]) { r.s.onFinal(x, true); await settle(); }
    expect(r.board.ops).toEqual(["highlight s1.root", "zoom_to s1", 'change s1 {"size":"bigger"}', 'change s1 {"size":"smaller"}']);
    expect(r.board.list).toHaveLength(0);
    expect(r.s.state.activity?.did).toEqual([{ k: "erased", what: "Tree" }]);
    r.s.undo();
    expect(r.board.titles()).toEqual(["Tree"]);
  });
  it("steps that miss their target say so, and never stop the others", async () => {
    const gone: Target = { id: "gone" };
    const r = rig([ok(cmd(0.9, { do: "animate", target: gone, motion: "point" }, { do: "change", target: gone, size: "bigger" }, { do: "erase", what: "it", target: gone }, { do: "camera", op: "zoom_to", target: gone }, { do: "camera", op: "zoom_in" }))]);
    r.s.onFinal("Point at it, make it bigger, remove it, then zoom in.", true);
    await settle();
    expect(r.s.state.activity?.did).toEqual([{ k: "missing" }, { k: "failed" }, { k: "missing" }, { k: "missing" }, { k: "camera" }]);
  });
  it("a guessed clear or remove (below commit confidence) does not run; harmless steps do", async () => {
    const r = rig([ok(draw(0.9, note("A"))), ok(cmd(0.7, { do: "erase", what: "all" }, { do: "erase", what: "it", target: { id: "s1" } }, { do: "camera", op: "zoom_fit" }))]);
    r.s.onFinal("a.", true);
    await settle();
    r.s.onFinal("hmm, clear.", true);
    await settle();
    expect(r.board.list).toHaveLength(1);
    expect(r.board.ops).toEqual(["zoom_fit"]);
    // The activity line says why the board was left alone, once, after what did run.
    expect(r.s.state.activity?.did).toEqual([{ k: "camera" }, { k: "unsure" }]);
  });
  it("a sure erase the words never point at does not run (teaching speech read as an order); one they point at does", async () => {
    const r = rig([
      ok(draw(0.9, formula("F = ma"))),
      ok(cmd(0.95, { do: "erase", what: "it", target: { id: "s1" } }, { do: "erase", what: "all" }, { do: "erase", what: "last" })),
      ok(cmd(0.95, { do: "erase", what: "it", target: { id: "s1" } })),
    ]);
    r.s.onFinal("force.", true);
    await settle();
    r.s.onFinal("Now we erase the error term from both sides of the equation.", true);
    await settle();
    expect(r.board.titles()).toEqual(["F = ma"]);
    expect(r.s.state.activity?.did).toEqual([{ k: "unsure" }]);
    r.s.onFinal("Remove that formula, please.", true);
    await settle();
    expect(r.board.titles()).toEqual([]);
  });

  it.each([
    ["last", "take away what you just drew", true], ["last", "scratch that", true], ["last", "oops, not that", true], ["last", "we erase the error term", false],
    ["all", "wipe the board", true], ["all", "clear everything", true], ["all", "we erase the error term", false],
    ["it", "remove that", true], ["it", "delete the diagram", true], ["it", "remove the server from the diagram", true], ["it", "get rid of the big server box", true],
    ["it", "we erase the error term from both sides of the equation", false], ["it", "the server removes old rows", false], ["all", "we remove it from the whole equation", false],
    ["all", "let me clean the whole board off", true], ["last", "the last term cancels", false],
  ] as const)("erase %s on '%s': %s", (what, said, want) => {
    expect(eraseOrdered(what === "it" ? { do: "erase", what, target: { id: "x" } } : { do: "erase", what }, said, what === "it" ? "Server" : "")).toBe(want);
  });

  it("a plan whose only step is a guessed erase says it was not sure, instead of saying nothing", async () => {
    const r = rig([ok(draw(0.9, note("A"))), ok(cmd(0.7, { do: "erase", what: "all" }))]);
    r.s.onFinal("a.", true);
    await settle();
    r.s.onFinal("hmm, clear.", true);
    await settle();
    expect(r.board.list).toHaveLength(1);
    expect(r.s.state.activity?.said).toBe("hmm, clear.");
    expect(r.s.state.activity?.did).toEqual([{ k: "unsure" }]);
  });
  it("undo skips steps whose drawings were all erased by hand", async () => {
    const r = rig([ok(draw(0.9, note("A"))), ok(draw(0.9, note("B")))]);
    for (const t of ["a.", "b."]) { r.s.onFinal(t, true); await settle(); }
    r.board.remove(["s2"]);
    expect(r.s.undo()).toBe(true); // B's step is skipped (nothing left of it), A's own step removes A
    expect(r.board.titles()).toEqual([]);
  });
});

describe("BoardSession: redraw (board-composition rule 10)", () => {
  const redraw = (id: string, ...items: Item[]): Plan => ({ ...draw(0.9, ...items), redrawOf: { id } });
  it("the new drawing takes the old one's place and its arrows; the old one goes; one undo brings it all back", async () => {
    const sketch: Item = { kind: "sketch", title: "Chloroplast", sketch: { parts: [] } } as never;
    const r = rig([ok(draw(0.9, note("Chloroplast"))), ok(draw(0.9, note("Cell"))), ok(plan(0.9, { do: "connect", from: { id: "s1" }, to: { id: "s2" } })), ok(redraw("s1", sketch))]);
    for (const line of ["A chloroplast.", "In a cell.", "Linked.", "No, a chloroplast is a green oval."]) { r.s.onFinal(line, true); await settle(); }
    expect(r.board.ops).toContain("replace s1 with s4");
    expect(r.board.titles()).toEqual(["Cell", "Chloroplast", "s4->s2"]); // the same name is not a repeat: it is the redraw
    expect(r.board.list.find((x) => x.id === "s4")!.kind).toBe("sketch");
    expect(r.s.state.activity!.did).toEqual([{ k: "drew", what: "Chloroplast" }]);
    expect(r.s.undo()).toBe(true);
    expect(r.board.titles().sort()).toEqual(["Cell", "Chloroplast", "s1->s2"].sort());
    expect(r.board.list.find((x) => x.title === "Chloroplast")!.kind).toBe("note"); // the old one is back
  });
  it("a redraw of a drawing that is gone, or one the board can't draw, changes nothing; a ref to the new one works", async () => {
    const r = rig([ok(draw(0.9, note("Bee"))), ok(redraw("s9", note("Bee striped"))), ok({ ...redraw("s1", { kind: "formula", tex: "x", variables: [], title: "F" }) }), ok({ ...redraw("s1", note("Bee with wings")), steps: [{ do: "draw", item: note("Bee with wings"), ref: "b" }, { do: "animate", target: { ref: "b" } as never, motion: "pulse" }] })]);
    r.board.failKinds.add("formula");
    for (const line of ["A bee.", "Draw it striped.", "As a formula.", "With wings."]) { r.s.onFinal(line, true); await settle(); }
    expect(r.board.titles()).toEqual(["Bee striped", "Bee with wings"]); // s9 unknown: a plain drawing; the formula failed; then replaced
    expect(r.s.state.activity!.did[0]).toEqual({ k: "drew", what: "Bee with wings" });
    expect(r.board.ops).toContain("pulse s3");
  });
});

describe("BoardSession: a fast talker", () => {
  // A seeded run of real-looking speech: finals every 150 to 900 ms, sentence ends, run-ons, pauses, interims, and a
  // model that takes 0.4 to 6 s per call. Every word must reach the model, at most one call runs at a time, and no
  // word waits longer than the call already running plus the quiet flush.
  function talk(seed: number, busyEvery = 0) {
    let x = seed;
    const rand = () => ((x = (x * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const c = fakeClock();
    const board = new FakeBoard();
    const calls: { at: number; fresh: string; ms: number }[] = [];
    let running = 0, most = 0, n = 0;
    const decide = (ctx: DecideContext) => new Promise<DecideResult>((res) => {
      const ms = 400 + Math.floor(rand() * 5600);
      calls.push({ at: c.clock.now(), fresh: ctx.fresh, ms });
      most = Math.max(most, ++running);
      const busy = busyEvery > 0 && ++n % busyEvery === 0;
      c.clock.setTimeout(() => { running--; res(busy ? { ok: false, error: "busy" } : ok(rand() < 0.5 ? NOTHING : draw(0.9, note(`n${calls.length}`)))); }, ms);
    });
    const s = new BoardSession({ decide, board, clock: c.clock });
    const said: { at: number; words: string[] }[] = [];
    return { s, c, calls, said, rand, most: () => most };
  }
  async function run(t: ReturnType<typeof talk>, finals: number) {
    for (let i = 0; i < finals; i++) {
      const words = Array.from({ length: 2 + Math.floor(t.rand() * 9) }, (_, k) => `w${i}x${k}`);
      const end = t.rand() < 0.45;
      t.said.push({ at: t.c.clock.now(), words });
      t.s.onFinal(words.join(" ") + (end ? "." : ""), end);
      if (t.rand() < 0.3) t.s.onSpeech("more");
      if (end && t.rand() < 0.3) t.s.onUtteranceEnd();
      await t.c.advance(150 + Math.floor(t.rand() * 750));
    }
    await t.c.advance(60_000);
  }

  it("every word reaches the model; one call at a time; no word waits longer than the running call plus the flush", async () => {
    const waits: number[] = [];
    for (const seed of [1, 7, 42, 99, 2026]) {
      const t = talk(seed);
      await run(t, 300);
      expect(t.most()).toBe(1);
      const longest = Math.max(...t.calls.map((k) => k.ms));
      for (const u of t.said) {
        const first = t.calls.find((k) => u.words.every((w) => k.fresh.split(/[\s.]+/).includes(w)));
        expect(first, `seed ${seed}: ${u.words.join(" ")}`).toBeDefined();
        // Interims push the flush back by up to one more flush; a mid-sentence word may wait for the sentence to end.
        expect(first!.at - u.at).toBeLessThanOrEqual(longest + 3 * SESSION.flushMs);
        waits.push(first!.at - u.at);
      }
    }
    waits.sort((a, b) => a - b);
    if (process.env.STATS) console.warn(`words waited p50 ${waits[waits.length >> 1]} ms, p95 ${waits[Math.floor(waits.length * 0.95)]} ms, max ${waits.at(-1)} ms`);
  });

  it("with the model busy now and then, words are still sent again until they get through (never more than maxCarries)", async () => {
    const t = talk(5, 4); // every 4th call is busy: never 3 in a row, so nothing is dropped
    await run(t, 200);
    for (const u of t.said) expect(t.calls.some((k) => u.words.every((w) => k.fresh.split(/[\s.]+/).includes(w)))).toBe(true);
  });
});

describe("BoardSession: held half-sentences expire", () => {
  for (const [name, end] of [["UtteranceEnd", "utterance"], ["the quiet flush", "flush"]] as const) {
    it(`after ${name}, an order is an order again and old words don't leak into the next sentence`, async () => {
      const r = rig([ok(draw(0.9, note("A")))]);
      r.s.onFinal("a.", true);
      await settle();
      r.s.onFinal("and once we are done with this one we can just", false); // decided mid-speech, drew nothing
      await settle();
      if (end === "utterance") r.s.onUtteranceEnd();
      else await r.advance(SESSION.flushMs);
      r.s.onFinal("Erase the board.", true);
      expect(r.board.list).toHaveLength(0); // ran as an order, no model call
      expect(r.decide).toHaveBeenCalledTimes(2);
      r.s.onFinal("Speed is distance over time.", true);
      await settle();
      expect(r.calls.at(-1)!.fresh).toBe("Speed is distance over time.");
    });
  }

  it("held words older than the quiet flush are dropped even if no flush or UtteranceEnd ran", async () => {
    let release: (v: DecideResult) => void = () => undefined;
    const r = rig([() => new Promise<DecideResult>((res) => (release = res))]);
    r.s.onFinal("one two three four five six seven eight nine ten", false);
    await settle();
    await r.advance(SESSION.flushMs); // the flush fires while the call is still running: it can't clear yet
    release(ok(NOTHING));
    await settle();
    await r.advance(SESSION.flushMs + 1);
    r.s.onFinal("Undo.", true);
    expect(r.s.state.notice).toBe("nothing_to_undo"); // an order, not speech
    r.s.onFinal("Later.", true);
    await settle();
    expect(r.calls.at(-1)!.fresh).toBe("Later.");
  });

  it("a run-on that keeps drawing nothing never carries more than SESSION.heldWords words", async () => {
    const r = rig();
    for (let i = 0; i < 12; i++) {
      r.s.onFinal(`w${i}a w${i}b w${i}c w${i}d w${i}e w${i}f w${i}g w${i}h w${i}i w${i}j`, false);
      await settle();
    }
    const last = r.calls.at(-1)!.fresh.split(" ");
    expect(last.length).toBeLessThanOrEqual(SESSION.heldWords + 10);
    expect(last.at(-1)).toBe("w11j");
  });
});

describe("BoardSession: focus on this", () => {
  it("frames the newest drawing still on the board, from the final or two matching interims", async () => {
    const r = rig([ok(draw(0.9, note("A"), note("B")))]);
    r.s.onFinal("a and b.", true);
    await settle();
    r.s.onFinal("Focus on this.", true);
    expect(r.board.ops).toEqual(["zoom_to s2"]);
    r.board.remove(["s2"]);
    r.s.onSpeech("zoom in on that");
    r.s.onSpeech("zoom in on that");
    expect(r.board.ops).toEqual(["zoom_to s2", "zoom_to s1"]);
    r.s.onFinal("Zoom in on that.", true); // already run from the interims
    expect(r.board.ops).toHaveLength(2);
  });

  it("sentence openers that only look like orders never fire from interims", () => {
    const r = rig();
    r.board.list.push({ id: "old", kind: "note", title: "Old", item: note("Old") });
    for (const t of ["look at this", "show me that", "go to it"]) {
      r.s.onSpeech(t);
      r.s.onSpeech(t);
    }
    expect(r.board.ops).toEqual([]);
  });

  it("uses a drawing restored from a reload, and says not found on an empty board", () => {
    const r = rig();
    r.s.onFinal("Focus on it.", true);
    expect(r.s.state.notice).toBe("not_found");
    expect(r.board.ops).toEqual([]);
    r.board.list.push({ id: "old", kind: "note", title: "Old", item: note("Old") });
    r.s.onFinal("Focus on it.", true);
    expect(r.board.ops).toEqual(["zoom_to old"]);
  });
});

describe("BoardSession: carrying out plans", () => {
  const circle: Item = { kind: "shape", shape: "circle", title: "circle" };
  const square: Item = { kind: "shape", shape: "square", title: "square" };
  const say = async (r: ReturnType<typeof rig>, t: string) => { r.s.onFinal(t, true); await settle(); };

  it("a topic's picture goes under its heading (seen live: the heading stayed in one column, the picture started the next)", async () => {
    const heart: Item = { kind: "doodle", doodle: "heart", title: "The heart" };
    const r = rig([ok(plan(0.9, { do: "draw", item: note("The Human Heart", "heading") }, { do: "draw", item: heart }, { do: "draw", item: circle }))]);
    await say(r, "Today we'll learn how the human heart works.");
    expect(r.board.placed).toEqual([{ id: "s2", at: { relation: "below", of: { id: "s1" } } }]); // only the drawing right after it
    // The model put it below an older drawing (seen live: under the team, which pushed its own heading below it).
    const older = rig([ok(draw(0.9, note("Team"))), ok(plan(0.9, { do: "draw", item: note("The Human Heart", "heading") }, { do: "draw", item: heart, at: { relation: "below", of: { id: "s1" } } }))]);
    await say(older, "This is the team.");
    await say(older, "Today we'll learn how the human heart works.");
    expect(older.board.placed).toEqual([{ id: "s3", at: { relation: "below", of: { id: "s2" } } }]);
    // Placed by the model, or after words: placed as said, or in reading order.
    const own = rig([ok(plan(0.9, { do: "draw", item: note("Heart", "heading") }, { do: "draw", item: heart, at: { relation: "right_of", of: { id: "s1" } } }, { do: "draw", item: note("Blood", "text") }, { do: "draw", item: circle }))]);
    await say(own, "The heart.");
    expect(own.board.placed).toEqual([{ id: "s2", at: { relation: "right_of", of: { id: "s1" } } }]);
  });

  it("a square inside a circle: the second drawing is placed by the first one's ref; one undo takes both", async () => {
    const r = rig([ok(plan(0.9, { do: "draw", ref: "c1", item: circle }, { do: "draw", item: square, at: { relation: "inside", of: { ref: "c1" } } }))]);
    await say(r, "Draw a square inside a circle.");
    expect(r.board.titles()).toEqual(["circle", "square"]);
    expect(r.board.placed).toEqual([{ id: "s2", at: { relation: "inside", of: { id: "s1" } } }]);
    expect(r.board.revealed).toEqual([["s1", "s2"]]);
    expect(r.s.state.activity).toEqual({ id: 1, said: "Draw a square inside a circle.", did: [{ k: "drew", what: "circle" }, { k: "drew", what: "square" }] });
    r.s.undo();
    expect(r.board.list).toHaveLength(0);
  });

  it("a ref that was never made, or a placement next to a drawing that is gone, draws nothing for that step", async () => {
    const r = rig([ok(plan(0.9, { do: "draw", item: square, at: { relation: "inside", of: { ref: "nope" } } }, { do: "draw", item: circle, at: { relation: "left_of", of: { id: "gone" } } }))]);
    await say(r, "x.");
    expect(r.board.list).toHaveLength(0);
    expect(r.s.state.activity?.did).toEqual([{ k: "missing" }, { k: "failed" }]);
  });

  it("composed drawings are never skipped as repeats; plain repeats are", async () => {
    const r = rig([ok(draw(0.9, circle)), ok(plan(0.9, { do: "draw", item: circle, at: { relation: "inside", of: { id: "s1" } } }, { do: "draw", item: circle }))]);
    await say(r, "a circle.");
    await say(r, "a circle inside it, and a circle.");
    expect(r.board.titles()).toEqual(["circle", "circle"]);
    expect(r.s.state.activity?.did).toEqual([{ k: "drew", what: "circle" }, { k: "repeat" }]);
  });

  it("add_to grows a diagram; undo puts it back as it was", async () => {
    const flow: Item = { kind: "diagram", title: "Flow", nodes: [{ id: "a", label: "app" }], edges: [] };
    const r = rig([ok(draw(0.9, flow)), ok(plan(0.9, { do: "add_to", target: { id: "s1" }, nodes: [{ id: "s", label: "server" }], edges: [{ from: "a", to: "s" }] }))]);
    await say(r, "the app.");
    await say(r, "then the server.");
    expect(r.board.titles()).toEqual(["Flow + server"]);
    expect(r.s.state.activity?.did).toEqual([{ k: "added", what: "Flow + server" }]);
    // The camera follows the diagram as it grows, so its newest part is never left off screen or under the mic.
    expect(r.board.revealed).toEqual([["s1"], ["s1"]]);
    r.s.undo();
    expect(r.board.titles()).toEqual(["Flow"]);
  });

  it("add_to on a diagram drawn in the same plan needs no snapshot: undo removes the whole thing", async () => {
    const flow: Item = { kind: "diagram", title: "Flow", nodes: [{ id: "a", label: "app" }], edges: [] };
    const r = rig([ok(plan(0.9, { do: "draw", ref: "f", item: flow }, { do: "add_to", target: { ref: "f" }, nodes: [{ id: "s", label: "server" }], edges: [] }, { do: "add_to", target: { id: "gone" }, nodes: [{ id: "x", label: "x" }], edges: [] }))]);
    await say(r, "app then server.");
    expect(r.s.state.activity?.did).toEqual([{ k: "drew", what: "Flow" }, { k: "added", what: "Flow + server" }, { k: "failed" }]);
    r.s.undo();
    expect(r.board.list).toHaveLength(0);
    r.board.missing.add("x");
    const failing = rig([ok(draw(0.9, flow)), ok(plan(0.9, { do: "add_to", target: { id: "s1" }, nodes: [{ id: "s", label: "server" }], edges: [] }))]);
    await say(failing, "app.");
    failing.board.missing.add("s1");
    await say(failing, "server.");
    expect(failing.s.state.activity?.did).toEqual([{ k: "failed" }]);
  });

  it("connect makes an arrow between two drawings; missing ends or a refused arrow say so", async () => {
    const r = rig([ok(draw(0.9, note("Sun"), note("Plant"))), ok(plan(0.9, { do: "connect", from: { id: "s1" }, to: { id: "s2" }, label: "light" }, { do: "connect", from: { id: "s1" }, to: { ref: "x" } }))]);
    await say(r, "sun and plant.");
    await say(r, "an arrow from the sun to the plant.");
    expect(r.board.titles()).toEqual(["Sun", "Plant", "s1->s2 light"]);
    expect(r.s.state.activity?.did).toEqual([{ k: "connected", what: "Sun → Plant" }, { k: "missing" }]);
    r.board.connect = () => null;
    r.s.onFinal("again.", true);
    r.decide.mockResolvedValueOnce(ok(plan(0.9, { do: "connect", from: { id: "s1" }, to: { id: "s2" } })));
    await settle();
  });

  it("change: move next to another drawing, recolour, rename; one undo reverts them all", async () => {
    const r = rig([ok(draw(0.9, note("A"), note("B"))), ok(plan(0.9,
      { do: "change", target: { id: "s1" }, at: { relation: "right_of", of: { id: "s2" } } },
      { do: "change", target: { id: "s1" }, color: "red" },
      { do: "change", target: { id: "s2" }, label: "Bee" },
      { do: "change", target: { id: "s1" }, at: { relation: "inside", of: { ref: "nope" } } },
    ))]);
    await say(r, "a b.");
    await say(r, "move A next to B, make it red, call B bee.");
    expect(r.s.state.activity?.did).toEqual([{ k: "moved", what: "A" }, { k: "recoloured", what: "A" }, { k: "relabelled", what: "Bee" }, { k: "missing" }]);
    expect(r.board.titles()).toEqual(["A", "Bee"]);
    r.s.undo();
    expect(r.board.titles()).toEqual(["A", "B"]);
  });

  it("animate plays the motion on drawings and parts; one made in the same plan can move at once", async () => {
    const r = rig([ok(draw(0.9, note("Earth"))), ok(plan(0.9, { do: "animate", target: { id: "s1" }, motion: "spin" }, { do: "draw", ref: "n", item: note("Flow") }, { do: "animate", target: { ref: "n" }, motion: "flow" }, { do: "animate", target: { id: "gone" }, motion: "pulse" }))]);
    await say(r, "earth.");
    await say(r, "the earth spins.");
    expect(r.board.ops).toEqual(["spin s1", "flow s2", "pulse gone"]);
    expect(r.s.state.activity?.did).toEqual([{ k: "animated", what: "Earth", motion: "spin" }, { k: "drew", what: "Flow" }, { k: "animated", what: "Flow", motion: "flow" }, { k: "missing" }]);
  });

  it("a plan that moves the camera itself is not followed by the automatic glide", async () => {
    const r = rig([ok(plan(0.9, { do: "draw", item: note("A") }, { do: "camera", op: "zoom_fit" }))]);
    await say(r, "a, then show everything.");
    expect(r.board.revealed).toEqual([]);
    expect(r.board.ops).toEqual(["zoom_fit"]);
    r.s.onFinal("Go back.", true); // the plan's camera move counts as the last camera order
    expect(r.board.ops).toEqual(["zoom_fit", "back"]);
  });

  it("pointing moves the view, so the new drawings in that plan are not glided to", async () => {
    const r = rig([ok(draw(0.9, note("A"))), ok(plan(0.9, { do: "draw", item: note("B") }, { do: "animate", target: { id: "s1" }, motion: "point" }))]);
    await say(r, "a.");
    await say(r, "b, and look at a.");
    expect(r.board.revealed).toEqual([["s1"]]);
  });

  it("erase all clears as one undoable step; a failing camera order reports nothing", async () => {
    const r = rig([ok(draw(0.9, note("A"))), ok(plan(0.9, { do: "erase", what: "all" }, { do: "erase", what: "all" })), ok(plan(0.9, { do: "camera", op: "back" }))]);
    await say(r, "a.");
    await say(r, "let's wipe everything off and start fresh.");
    expect(r.s.state.activity?.did).toEqual([{ k: "cleared" }, { k: "missing" }]);
    r.s.undo();
    expect(r.board.titles()).toEqual(["A"]);
    await say(r, "take me to where we were before.");
    expect(r.s.state.activity?.id).toBe(2); // nothing ran, nothing new reported
  });

  it("an unsure plan does nothing and says so; an empty plan says nothing", async () => {
    const r = rig([ok(draw(0.4, note("Guess"))), ok(NOTHING)]);
    await say(r, "maybe something.");
    expect(r.board.list).toHaveLength(0);
    expect(r.s.state.activity).toEqual({ id: 1, said: "maybe something.", did: [{ k: "unsure" }] });
    await say(r, "um, okay.");
    expect(r.s.state.activity?.id).toBe(1);
  });

  it("a step that throws is reported and the rest still run", async () => {
    const r = rig([ok(draw(0.9, note("A"))), ok(plan(0.9, { do: "change", target: { id: "s1" }, size: "bigger" }, { do: "draw", item: note("B") }))]);
    await say(r, "a.");
    r.board.change = () => { throw new Error("tldraw"); };
    await say(r, "bigger, and b.");
    expect(r.s.state.activity?.did).toEqual([{ k: "failed" }, { k: "drew", what: "B" }]);
  });

  it("two changes to one drawing in a plan: undo goes back to before the first, not between them", async () => {
    const r = rig([ok(draw(0.9, note("A"))), ok(plan(0.9, { do: "change", target: { id: "s1" }, label: "X" }, { do: "change", target: { id: "s1" }, label: "Y" }))]);
    await say(r, "a.");
    await say(r, "call it x, no, y.");
    expect(r.board.titles()).toEqual(["Y"]);
    r.s.undo();
    expect(r.board.titles()).toEqual(["A"]);
  });

  it("growing a diagram can push other drawings aside: undo puts those back too, and leaves out what the plan drew", async () => {
    const flow: Item = { kind: "diagram", title: "Flow", nodes: [{ id: "a", label: "app" }], edges: [] };
    const r = rig([ok(draw(0.9, flow, note("Below"))), ok(plan(0.9, { do: "draw", item: note("New") }, { do: "add_to", target: { id: "s1" }, nodes: [{ id: "s", label: "server" }], edges: [] }, { do: "change", target: { id: "s1" }, color: "red" }))]);
    await say(r, "app, and a note.");
    const grow = r.board.addTo.bind(r.board);
    r.board.addTo = (t, nodes) => { r.board.list.find((x) => x.id === "s2")!.title = "Below (pushed)"; return grow(t, nodes); };
    const snap = vi.spyOn(r.board, "snapshot");
    await say(r, "a new note, then the server.");
    expect(snap.mock.calls).toEqual([[["s1", "s2"]], [["s1", "s2"]]]); // s3, drawn by this plan, is not in them
    expect(r.board.titles()).toEqual(["Flow + server", "Below (pushed)", "New"]);
    r.s.undo();
    expect(r.board.titles()).toEqual(["Flow", "Below"]);
  });

  it("a plan step on a part of a drawing made in the same plan, and steps whose refs were never made", async () => {
    const tree: Item = { kind: "diagram", title: "Tree", nodes: [{ id: "root", label: "Root" }], edges: [] };
    const r = rig([ok(plan(0.9,
      { do: "draw", ref: "t", item: tree },
      { do: "animate", target: { ref: "t", part: "root" }, motion: "point" },
      { do: "add_to", target: { ref: "nope" }, nodes: [{ id: "x", label: "x" }], edges: [] },
      { do: "camera", op: "zoom_to" },
      { do: "erase", what: "it" },
    ))]);
    await say(r, "a tree; look at its root.");
    expect(r.board.ops).toEqual(["highlight s1.root"]);
    expect(r.s.state.activity?.did).toEqual([{ k: "drew", what: "Tree" }, { k: "animated", what: "root", motion: "point" }, { k: "missing" }, { k: "missing" }, { k: "missing" }]);
  });

  it("an arrow the board refuses is reported as failed, not missing", async () => {
    const r = rig([ok(draw(0.9, note("Sun"), note("Plant"))), ok(plan(0.9, { do: "connect", from: { id: "s1" }, to: { id: "s2" } }))]);
    await say(r, "sun and plant.");
    r.board.connect = () => null;
    await say(r, "connect them.");
    expect(r.s.state.activity?.did).toEqual([{ k: "failed" }]);
  });

  it("'undo that' from the AI with nothing to undo reports nothing done", async () => {
    const r = rig([ok(plan(0.9, { do: "erase", what: "last" }))]);
    await say(r, "hmm, I would rather not have whatever you drew just now.");
    expect(r.decide).toHaveBeenCalledTimes(1); // went to the model, not the order grammar
    expect(r.s.state.notice).toBe("nothing_to_undo");
    expect(r.s.state.activity?.did ?? []).toEqual([]);
  });

  it("a board that throws while a plan runs shows draw_failed and keeps listening", async () => {
    const r = rig([ok(draw(0.9, note("A"))), ok(draw(0.9, note("B")))]);
    const items = r.board.items.bind(r.board);
    let n = 0;
    r.board.items = () => { if (++n === 2) throw new Error("tldraw"); return items(); }; // 1: the context, 2: inside the plan
    await say(r, "a.");
    expect(r.s.state.notice).toBe("draw_failed");
    expect(r.s.state.thinking).toBe(false);
    await say(r, "b.");
    expect(r.board.titles()).toEqual(["B"]);
  });

  it("focus on the newest drawing skips a step whose drawings were all erased by hand", async () => {
    const r = rig([ok(draw(0.9, note("A"))), ok(draw(0.9, note("B")))]);
    await say(r, "a.");
    await say(r, "b.");
    r.board.list = r.board.list.filter((x) => x.id !== "s2");
    r.s.onFinal("Focus on this.", true);
    expect(r.board.ops.at(-1)).toBe("zoom_to s1");
  });
});

describe("BoardSession: a demo stays alive while the presenter talks", () => {
  const LOOK = { names: [{ label: "App server", aliases: ["server", "backend"] }, { label: "Gemini", aliases: ["the model"] }, { label: "Browser", aliases: [] }], brand: "#3B3FD8" };
  const system = (r: ReturnType<typeof rig>, inView?: boolean) => {
    const id = r.board.create({ kind: "diagram", title: "How it works", nodes: [], edges: [] })!;
    const row = r.board.list.find((x) => x.id === id)!;
    Object.assign(row, { parts: [{ id: "browser", label: "Browser" }, { id: "server", label: "App server" }, { id: "gemini", label: "Gemini" }] }, inView === undefined ? {} : { inView });
    return id;
  };
  const motion = (r: ReturnType<typeof rig>) => r.board.ops.filter((o) => /^(packet|mention) /.test(o));

  it("a packet runs the newest diagram on screen while they talk, at most every 5 s, in the brand colour", async () => {
    const r = rig();
    r.s.setPack("chalkify", LOOK);
    const old = system(r), id = system(r);
    r.s.onSpeech("so the request");
    expect(motion(r)).toEqual([`packet ${id} #3B3FD8`]);
    expect(old).not.toBe(id);
    await r.advance(SESSION.packetMs - 1);
    r.s.onSpeech("goes on");
    expect(motion(r)).toHaveLength(1);
    await r.advance(1);
    r.s.onSpeech("and on");
    expect(motion(r)).toEqual([`packet ${id} #3B3FD8`, `packet ${id} #3B3FD8`]);
  });

  it("no packet: in a lesson, with no diagram of 2+ parts on screen, right after the board acted, or when nothing could move", async () => {
    const lesson = rig();
    system(lesson);
    lesson.s.onSpeech("we talk");
    expect(motion(lesson)).toEqual([]);

    const r = rig([ok(draw(0.9, note("Hello")))]);
    r.s.setPack("chalkify", { names: [] });
    r.s.onSpeech("nothing drawn yet"); // an empty board
    r.board.create({ kind: "diagram", title: "No parts listed", nodes: [], edges: [] });
    r.s.onSpeech("a diagram with no parts listed");
    const id = system(r, false);
    r.s.onSpeech("off screen");
    r.board.list.find((x) => x.id === id)!.inView = true;
    r.board.list.find((x) => x.id === id)!.parts = [{ id: "a", label: "A" }];
    r.s.onSpeech("one part only");
    expect(motion(r)).toEqual([]);
    r.s.onFinal("Hello everyone.", true); // the board acts on this line...
    await settle();
    expect(r.board.titles()).toContain("Hello");
    r.board.list.find((x) => x.id === id)!.parts = [{ id: "a", label: "A" }, { id: "b", label: "B" }];
    await r.advance(SESSION.packetMs - 1);
    r.s.onSpeech("and then");
    expect(motion(r)).toEqual([]); // ...so its own drawing plays first
    await r.advance(SESSION.settleMs - SESSION.packetMs + 1);
    r.board.still = true; // reduced motion: the board moved nothing, so it tries again next time
    r.s.onSpeech("still talking");
    r.board.still = false;
    r.s.onSpeech("still talking");
    expect(motion(r)).toEqual([`packet ${id}`]); // no brand colour: the board's own
  });

  it("a part named again rings and wiggles once (its label or a pack alias), at most 2 a line, again only after 8 s", async () => {
    const r = rig();
    r.s.setPack("chalkify", LOOK);
    const id = system(r);
    r.s.onFinal("The backend keeps the keys.", false); // "backend" is App server's alias
    expect(motion(r)).toEqual([`mention ${id}.server #3B3FD8`, `packet ${id} #3B3FD8`]);
    r.board.ops = [];
    r.s.onFinal("The server asks Gemini and the browser waits.", false);
    expect(motion(r)).toEqual([`mention ${id}.browser #3B3FD8`, `mention ${id}.gemini #3B3FD8`]); // server rang 0 s ago
    r.board.ops = [];
    await r.advance(SESSION.mentionMs);
    r.s.onFinal("The servers are fast, and the server is here.", false); // "servers" is not "server"; "server" is
    expect(motion(r).filter((o) => o.startsWith("mention"))).toEqual([`mention ${id}.server #3B3FD8`]);
    await r.advance(SESSION.mentionMs);
    r.board.ops = [];
    r.s.onFinal("The browser, the server and Gemini.", false); // three named: two ring, the rest waits
    expect(motion(r).filter((o) => o.startsWith("mention"))).toEqual([`mention ${id}.browser #3B3FD8`, `mention ${id}.server #3B3FD8`]);
    await r.advance(SESSION.mentionMs);
    r.board.ops = [];
    r.board.still = true; // nothing could move: not counted, so it can ring next time
    r.s.onFinal("Gemini.", false);
    r.board.still = false;
    r.s.onFinal("Gemini.", false);
    expect(motion(r).filter((o) => o.startsWith("mention"))).toEqual([`mention ${id}.gemini #3B3FD8`]);
  });

  it("no mention ring when they ask to point (the AI rings it), for orders to the board, off screen, or in a lesson", async () => {
    const r = rig();
    r.s.setPack("chalkify", LOOK);
    const id = system(r);
    r.s.onFinal("Point out the server.", true);
    r.s.onFinal("Zoom out.", true);
    r.s.onFinal("Can you show me Gemini?", true);
    expect(motion(r).filter((o) => o.startsWith("mention"))).toEqual([]);
    r.board.list.find((x) => x.id === id)!.inView = false;
    r.s.onFinal("The server again.", false);
    expect(motion(r).filter((o) => o.startsWith("mention"))).toEqual([]);
    const lesson = rig();
    system(lesson);
    lesson.s.onFinal("The server again.", false);
    expect(motion(lesson)).toEqual([]);
    // Without the pack's names, only the label itself counts.
    const plain = rig();
    plain.s.setPack("chalkify");
    const p = system(plain);
    plain.s.onFinal("The backend and the App server.", false);
    expect(motion(plain).filter((o) => o.startsWith("mention"))).toEqual([`mention ${p}.server`]);
  });
});

describe("BoardSession: the demo opening plays from the presenter's words", () => {
  const CUES: OpeningCues = {
    product: "Chalkify", problem: "slide decks", line: "Say it. See it.", lineCues: ["say it see it"],
    next: { title: "How it listens", cues: ["it listens"] }, brand: "#3B3FD8",
  };
  const demo = (answers: Parameters<typeof rig>[0] = []) => {
    const r = rig(answers);
    r.s.setPack("chalkify", { names: [], opening: CUES });
    return r;
  };
  const opening = (r: ReturnType<typeof rig>) => r.board.list.filter((x) => x.kind === "opening").map((x) => x.title);
  const gap = OPENING.holdMs + MOTION.maxRevealMs;

  it("each line moves it one step: problem, name, tagline, up next; the activity line says so; the model still hears every line", async () => {
    const r = demo();
    r.s.onFinal("Nobody wants another slide deck.", true);
    expect(opening(r)).toEqual(["slide decks"]);
    expect(r.s.state.activity?.did).toEqual([{ k: "drew", what: "slide decks" }]);
    expect(r.board.revealed.at(-1)).toEqual([r.board.list[0]!.id]);
    r.s.onFinal("So we built Chalkify.", true);
    r.s.onFinal("Say it, see it.", true);
    r.s.onFinal("First, how it listens.", true);
    expect(opening(r)).toEqual(["Up next: How it listens"]);
    expect(r.board.ops.filter((o) => o.startsWith("open"))).toEqual(["open problem", "open name", "open line", "open next"]);
    for (let i = 0; i < 5; i++) await settle(); // the first call returns, then the rest go out together
    const heard = r.calls.map((c) => c.fresh).join(" ");
    for (const line of ["slide deck", "Chalkify", "see it", "listens"]) expect(heard).toContain(line); // lines said quickly are sent together
  });

  it("a line that says several plays them one after another, the next once the one before has drawn and been read", async () => {
    const r = demo();
    r.s.onFinal("Slide decks are dead, so we built Chalkify. Say it, see it.", true);
    expect(opening(r)).toEqual(["slide decks"]);
    await r.advance(gap - 1);
    expect(opening(r)).toEqual(["slide decks"]);
    await r.advance(1);
    expect(opening(r)).toEqual(["Chalkify"]);
    await r.advance(gap);
    expect(opening(r)).toEqual(["Say it. See it."]);
  });

  it("a waiting step is skipped when a later line moved the opening on, and Z cancels the steps still waiting", async () => {
    const r = demo();
    r.s.onFinal("Slide decks? We built Chalkify.", true); // the name waits its turn
    r.s.onFinal("Chalkify: say it, see it.", true); // says the name again: it plays now, the tagline waits
    expect(opening(r)).toEqual(["Chalkify"]);
    await r.advance(gap);
    expect(opening(r)).toEqual(["Say it. See it."]);
    expect(r.board.ops.filter((o) => o === "open name")).toHaveLength(1); // the first line's name was passed by
    // Erased while a step waits (by hand, by the AI or "erase the board"): it stays erased.
    const gone = demo();
    gone.s.onFinal("Slide decks are dead, so we built Chalkify.", true);
    gone.board.list = [];
    await gone.advance(gap);
    expect(opening(gone)).toEqual([]);
    // Closing the board leaves no step waiting.
    const closed = demo();
    closed.s.onFinal("Slide decks are dead, so we built Chalkify.", true);
    expect(closed.pending()).toBeGreaterThan(0);
    closed.s.dispose();
    expect(closed.pending()).toBe(0);
    const u = demo();
    u.s.onFinal("Slide decks are dead, so we built Chalkify.", true);
    u.s.undo();
    await u.advance(gap);
    expect(opening(u)).toEqual([]);
  });

  it("Z takes back one step at a time: the step before comes back, then the opening goes", () => {
    const r = demo();
    r.s.onFinal("Slide decks.", true);
    r.s.onFinal("Chalkify.", true);
    expect(r.s.undo()).toBe(true);
    expect(opening(r)).toEqual(["slide decks"]);
    expect(r.s.undo()).toBe(true);
    expect(opening(r)).toEqual([]);
  });

  it("the model's own copy of the opening's words is dropped; everything else it draws stays", async () => {
    const diagram: Item = { kind: "diagram", title: "How it listens", nodes: [{ id: "b", label: "Browser" }], edges: [] }; // the topic's title, but content
    const r = demo([ok(plan(0.9, { do: "draw", item: note("Chalkify", "heading") }, { do: "draw", item: { kind: "doodle", doodle: "person-teaching", title: "Say it, see it" } }, { do: "draw", item: diagram }, { do: "draw", item: note("Up next: listening", "heading") }, { do: "draw", item: note("How it listens", "heading") }))]);
    r.s.onFinal("This is Chalkify.", true);
    await settle();
    expect(r.board.titles()).toEqual(["Chalkify", "How it listens"]); // the opening, and the model's diagram
    // Before any opening is on the board, the model may write the name like any heading.
    const lesson = rig([ok(draw(0.9, note("Chalkify", "heading")))]);
    lesson.s.setPack("chalkify", { names: [], opening: CUES });
    lesson.s.onFinal("Hello everyone.", true);
    await settle();
    expect(lesson.board.titles()).toEqual(["Chalkify"]);
    expect(lesson.board.list[0]!.kind).toBe("note");
  });

  it("no opening in a lesson, without the pack's opening, or for a tagline or topic alone; never again once it finished", () => {
    const lesson = rig();
    lesson.s.onFinal("Slide decks. This is Chalkify.", true);
    expect(opening(lesson)).toEqual([]);
    const bare = rig();
    bare.s.setPack("chalkify", { names: [] });
    bare.s.onFinal("This is Chalkify.", true);
    expect(opening(bare)).toEqual([]);
    const r = demo();
    r.s.onFinal("Say it, see it. It listens.", true);
    expect(opening(r)).toEqual([]);
    r.s.onFinal("This is Chalkify. It listens.", true);
    expect(opening(r)).toEqual(["Chalkify"]);
    return r.advance(gap).then(() => {
      expect(opening(r)).toEqual(["Up next: How it listens"]); // no tagline said: name, then the topic
      r.s.runCommand("clear");
      r.s.onFinal("Slide decks. This is Chalkify.", true);
      expect(opening(r)).toEqual([]); // finished: erasing the board doesn't start it again
    });
  });

  it("it only opens the talk: never once a topic, a drawing of the talk or the closing has begun (seen live at the very end)", async () => {
    const CL: ClosingCues = { product: "Chalkify", brand: "#3B3FD8", cta: "Try Chalkify today", cues: [], topics: [{ title: "How it listens", cues: ["it listens"], part: "talk" }] };
    const closingLine = demo();
    closingLine.s.setPack("chalkify", { names: [], opening: CUES, closing: CL });
    closingLine.s.onFinal("So, try Chalkify today.", true);
    expect(opening(closingLine)).toEqual([]);
    const topic = demo();
    topic.s.setPack("chalkify", { names: [], opening: CUES, closing: CL });
    topic.s.onFinal("It listens.", true);
    topic.s.onFinal("Chalkify.", true);
    expect(opening(topic)).toEqual([]);
    const drawn = demo([ok(draw(0.9, { kind: "diagram", title: "D", nodes: [{ id: "a", label: "A" }], edges: [] }))]);
    drawn.s.onFinal("Here is how it works.", true);
    await settle();
    drawn.s.onFinal("Chalkify.", true);
    expect(opening(drawn)).toEqual([]);
    const words = demo([ok(draw(0.9, note("Hello", "heading")))]); // a heading the model wrote first doesn't count
    words.s.onFinal("Hello everyone.", true);
    await settle();
    words.s.onFinal("This is Chalkify.", true);
    expect(opening(words)).toEqual(["Chalkify"]);
  });

  it("once anything else is drawn after it began, the opening is over: no late step (seen live: 'Up next' after the team)", async () => {
    const TEAM = { product: "Chalkify", brand: "#3B3FD8", members: [{ name: "Asha" }] };
    const r = rig();
    r.s.setPack("chalkify", { names: [], opening: CUES, team: TEAM });
    r.s.onFinal("Say it, see it. This is Chalkify.", true);
    await r.advance(gap);
    r.s.onFinal("I'm Asha.", true);
    r.s.onFinal("First, how it listens.", true);
    expect(opening(r)).toEqual(["Say it. See it."]);
    // A step still waiting from one line is dropped too, when the board moved on before its turn.
    const w = rig([ok(draw(0.9, { kind: "diagram", title: "D", nodes: [{ id: "a", label: "A" }], edges: [] }))]);
    w.s.setPack("chalkify", { names: [], opening: CUES });
    w.s.onFinal("Slide decks are dead, so we built Chalkify.", true);
    await settle();
    await w.advance(gap);
    expect(opening(w)).toEqual(["slide decks"]);
    // Something on the board before the opening began doesn't end it.
    const before = rig();
    before.s.setPack("chalkify", { names: [], opening: CUES, team: TEAM });
    before.s.onFinal("I'm Asha.", true);
    before.s.onFinal("This is Chalkify.", true);
    before.s.onFinal("Say it, see it.", true);
    expect(opening(before)).toEqual(["Say it. See it."]);
  });

  it("after a reload it carries on from the step on the board; a step the board can't draw is not counted", () => {
    const r = demo();
    r.board.create({ kind: "opening", look: { stage: "name", text: "Chalkify", fontPx: 112, ink: "#3B3FD8", underline: true } });
    r.s.onFinal("Say it, see it.", true);
    expect(opening(r)).toEqual(["Say it. See it."]);
    const odd = demo();
    odd.board.create({ kind: "opening", look: { stage: "name", text: "Renamed by hand", fontPx: 112, ink: "#3B3FD8", underline: true } });
    odd.s.onFinal("Slide decks. Chalkify. It listens.", true); // a step it can't place reads as finished
    expect(opening(odd)).toEqual(["Renamed by hand"]);
    const failing = demo();
    failing.board.failNext = true;
    failing.s.onFinal("Slide decks.", true);
    expect(opening(failing)).toEqual([]);
    expect(failing.s.undo()).toBe(false);
  });
});

describe("BoardSession: the team intro draws each teammate as they are named", () => {
  const TEAMC: TeamCues = { product: "Chalkify", brand: "#3B3FD8", members: [
    { name: "Asha Rao", role: "engineer", photo: "/team/asha.jpg" }, { name: "Ben Ito", saidAs: "benny", role: "design" }, { name: "Chen Wei" },
  ] };
  const demo = (answers: Parameters<typeof rig>[0] = [], look: Partial<DemoLook> = {}) => {
    const r = rig(answers);
    r.s.setPack("chalkify", { names: [], team: TEAMC, ...look });
    return r;
  };
  const team = (r: ReturnType<typeof rig>) => r.board.list.filter((x) => x.kind === "team").flatMap((x) => (x.item as { team: TeamDrawing }).team.members.map((m) => m.name));

  it("each name joins the team, in the order said; how it's said and a first name count; the activity line names them", () => {
    const r = demo();
    r.s.onFinal("I'm here with benny and Asha.", true);
    expect(team(r)).toEqual(["Ben Ito", "Asha Rao"]);
    expect(r.s.state.activity?.did).toEqual([{ k: "drew", what: "Ben Ito" }, { k: "drew", what: "Asha Rao" }]);
    const t = r.board.list.find((x) => x.kind === "team")!.item as { team: TeamDrawing };
    expect(t.team).toEqual({ product: "Chalkify", brand: "#3B3FD8", members: [{ name: "Ben Ito", role: "design" }, { name: "Asha Rao", role: "engineer", photo: "/team/asha.jpg" }] }); // "how it's said" is not drawn
    r.s.onFinal("And Chen Wei runs research. Asha again.", true);
    expect(team(r)).toEqual(["Ben Ito", "Asha Rao", "Chen Wei"]); // each once
    expect(r.board.ops.filter((o) => o.startsWith("team"))).toEqual(["team Ben Ito, Asha Rao", "team Ben Ito, Asha Rao, Chen Wei"]);
    expect(r.board.revealed.at(-1)).toEqual([r.board.list[0]!.id]);
  });

  it("Z takes back the last line's teammates, then the team; the logo goes with the team", () => {
    const r = demo([], {});
    r.s.setPack("chalkify", { names: [], team: { ...TEAMC, logo: "<svg/>" } });
    r.s.onFinal("Meet Asha.", true);
    r.s.onFinal("And Ben Ito.", true);
    expect((r.board.list[0]!.item as { team: TeamDrawing }).team.logo).toBe("<svg/>");
    r.s.undo();
    expect(team(r)).toEqual(["Asha Rao"]);
    r.s.undo();
    expect(team(r)).toEqual([]);
  });

  it("the model's own notes of names and roles are dropped once the team is drawn; its other drawings stay", async () => {
    const r = demo([ok(plan(0.9, { do: "draw", item: note("Asha Rao") }, { do: "draw", item: note("engineer") }, { do: "draw", item: note("Asha Rao engineer") }, { do: "draw", item: note("Launch plan", "heading") }))]);
    r.s.onFinal("Asha Rao is our engineer.", true);
    await settle();
    expect(r.board.titles()).toEqual(["Team", "Launch plan"]);
  });

  it("nothing in a lesson, without a team in the pack, for a name not on the team, or when the board can't draw it", () => {
    const lesson = rig();
    lesson.s.onFinal("Meet Asha Rao.", true);
    expect(team(lesson)).toEqual([]);
    const none = rig();
    none.s.setPack("chalkify", { names: [] });
    none.s.onFinal("Meet Asha Rao.", true);
    expect(team(none)).toEqual([]);
    const r = demo();
    r.s.onFinal("Meet Dana.", true);
    expect(team(r)).toEqual([]);
    r.board.failNext = true;
    r.s.onFinal("Meet Asha.", true);
    expect(team(r)).toEqual([]);
    expect(r.s.undo()).toBe(false);
  });
});

describe("BoardSession: the closing (Bookend) recaps the talk, then the call to action turns back into the name", () => {
  const CL: ClosingCues = { product: "Chalkify", brand: "#3B3FD8", logo: "<svg/>", cta: "Try Chalkify today", cues: ["thank you"], topics: [
    { title: "What it is", cues: ["this is chalkify"], part: "opening" },
    { title: "How it listens", cues: ["it listens"], part: "talk" },
    { title: "How it decides", cues: ["it decides"], part: "talk" },
    { title: "Wrap up", cues: ["thank you"], part: "closing" },
  ] };
  const diagram = (title: string): Item => ({ kind: "diagram", title, nodes: [{ id: "a", label: title }], edges: [] });
  const demo = (answers: Parameters<typeof rig>[0] = [], look: Partial<DemoLook> = {}) => {
    const r = rig(answers);
    r.s.setPack("chalkify", { names: [], closing: CL, ...look });
    return r;
  };
  const after = MOTION.maxRevealMs + CLOSING.holdMs;

  it("shows everything, then one picture per topic and the call to action under it; once read, it turns into the name", async () => {
    const r = demo([ok(draw(0.9, diagram("Mic flow"), note("A note"))), ok(draw(0.9, diagram("Model call"))), ok(plan(0.9, { do: "draw", item: note("Try Chalkify today", "heading") }))]);
    r.s.onFinal("First, it listens.", true);
    await settle();
    r.s.onFinal("Then it decides.", true);
    await settle();
    r.s.onFinal("Thank you, and try Chalkify today.", true);
    expect(r.board.ops.at(-1)).toBe("zoom_fit"); // the whole board first
    await settle();
    expect(r.board.titles()).toEqual(["Mic flow", "A note", "Model call"]); // the model's copy of the call to action is dropped
    await r.advance(CLOSING.showMs);
    const [mic, , model] = r.board.list;
    const recap = r.board.list.find((x) => x.kind === "recap")!;
    expect(r.board.ops).toContain(`recap ${mic!.id}:How it listens, ${model!.id}:How it decides`); // the diagram over the note
    expect(r.board.ops).toContain(`open cta below ${recap.id}`);
    expect(r.board.list.find((x) => x.kind === "closing")!.title).toBe("Try Chalkify today");
    expect(r.board.revealed.at(-1)).toEqual([recap.id, r.board.list.find((x) => x.kind === "closing")!.id, "forced"]);
    await r.advance(after);
    expect(r.board.list.find((x) => x.kind === "closing")!.title).toBe("Chalkify");
    expect((r.board.list.find((x) => x.kind === "closing")!.item as { look: OpeningLook }).look).toMatchObject({ stage: "end", underline: true, logo: "<svg/>" });
    expect(r.s.state.activity?.did).toEqual([{ k: "drew", what: "Chalkify" }]);
    r.s.onFinal("Thank you again.", true); // once a session
    expect(r.board.ops.filter((o) => o === "zoom_fit")).toHaveLength(1);
  });

  it("Z takes back the name (the call to action comes back), then the recap and call to action", async () => {
    const r = demo([ok(draw(0.9, diagram("Mic flow")))]);
    r.s.onFinal("It listens.", true);
    await settle();
    r.s.onFinal("Try Chalkify today!", true);
    await r.advance(CLOSING.showMs + after);
    r.s.undo();
    expect(r.board.list.find((x) => x.kind === "closing")!.title).toBe("Try Chalkify today");
    r.s.undo();
    expect(r.board.list.map((x) => x.kind)).toEqual(["diagram"]);
  });

  it("Z while it waits cancels it, and it can start again; a step whose drawing is gone does nothing", async () => {
    const r = demo();
    r.s.onFinal("Thank you.", true);
    r.s.undo();
    await r.advance(CLOSING.showMs + after);
    expect(r.board.list).toEqual([]);
    r.s.onFinal("Thank you.", true);
    await r.advance(CLOSING.showMs);
    expect(r.board.list.map((x) => x.kind)).toEqual(["closing"]); // nothing to recap: just the call to action
    r.board.list = [];
    await r.advance(after);
    expect(r.board.list).toEqual([]);
    // Z while the call to action is read: it goes, and saying it again plays the closing again.
    const held = demo([ok(draw(0.9, diagram("Mic flow")))]);
    held.s.onFinal("It listens.", true);
    await settle();
    held.s.onFinal("Thank you.", true);
    await held.advance(CLOSING.showMs);
    held.s.undo();
    await held.advance(after);
    expect(held.board.list.map((x) => x.kind)).toEqual(["diagram"]);
    held.s.onFinal("Thank you.", true);
    await held.advance(CLOSING.showMs + after);
    expect(held.board.list.find((x) => x.kind === "closing")!.title).toBe("Chalkify");
    // The lockup can't be drawn: the recap still is, and nothing waits to morph.
    const half = demo([ok(draw(0.9, diagram("Mic flow")))]);
    half.s.onFinal("It listens.", true);
    await settle();
    half.board.failKinds.add("closing");
    half.s.onFinal("Thank you.", true);
    await half.advance(CLOSING.showMs);
    expect(half.board.list.map((x) => x.kind)).toEqual(["diagram", "recap"]);
    expect(half.pending()).toBe(0);
    const closed = demo();
    closed.s.onFinal("Thank you.", true);
    closed.s.dispose();
    expect(closed.pending()).toBe(0);
  });

  it("drawings made before any topic, the opening's 'Up next' topic, and a board that can't draw", async () => {
    const r = demo([ok(draw(0.9, diagram("Early")))], { opening: { product: "Chalkify", lineCues: [], next: { title: "How it decides", cues: ["it decides"] }, brand: "#3B3FD8" } });
    r.s.onFinal("Chalkify.", true);
    r.s.onFinal("It decides.", true); // "Up next: How it decides", and that topic
    await settle();
    r.s.onFinal("Thank you.", true);
    await r.advance(CLOSING.showMs);
    expect(r.board.ops.find((o) => o.startsWith("recap"))).toBe(`recap ${r.board.list.find((x) => x.title === "Early")!.id}:How it decides`);
    const none = demo([ok(draw(0.9, diagram("Untopical")))]);
    none.s.onFinal("Hello.", true);
    await settle();
    none.s.onFinal("Thank you.", true);
    await none.advance(CLOSING.showMs);
    expect(none.board.ops.find((o) => o.startsWith("recap"))).toBe(`recap ${none.board.list[0]!.id}:`); // no topics known: the drawings themselves
    const failing = demo();
    failing.s.onFinal("Thank you.", true);
    failing.board.failNext = true;
    await failing.advance(CLOSING.showMs);
    expect(failing.board.list).toEqual([]);
    expect(failing.s.undo()).toBe(false);
  });

  it("nothing in a lesson, without a call to action, or for a line that doesn't close", () => {
    const lesson = rig();
    lesson.s.onFinal("Thank you, try Chalkify today.", true);
    const bare = rig();
    bare.s.setPack("chalkify", { names: [] });
    bare.s.onFinal("Thank you, try Chalkify today.", true);
    const r = demo();
    r.s.onFinal("Thanks for coming.", true);
    for (const x of [lesson, bare, r]) expect(x.board.ops).not.toContain("zoom_fit");
  });
});

describe("BoardSession: second take", () => {
  const diagram = (title: string, n = 2): Item => ({ kind: "diagram", title, nodes: Array.from({ length: n }, (_, i) => ({ id: `n${i}`, label: `${title} ${i}` })), edges: [] });
  const heart: Item = { kind: "doodle", doodle: "heart", title: "Heart" };
  /** A diagram on the board lists its nodes as parts, as the real board does. */
  const onBoard = (r: ReturnType<typeof rig>, item: Item) => {
    const id = r.board.create(item)!;
    r.board.list.find((x) => x.id === id)!.parts = item.kind === "diagram" ? item.nodes.map((n) => ({ id: n.id, label: n.label })) : undefined;
  };
  const takePlan = (of: string, item: Item, more: Partial<Plan> = {}): Plan => ({ ...draw(0.9, item), retakeOf: { id: of }, ...more });

  it("draws the take right of the original, marks it take 1, and joins them with a dashed 'or' link; one undo takes both", async () => {
    const r = rig([ok(takePlan("s1", heart))]);
    onBoard(r, diagram("Blood flow"));
    r.s.onFinal("Let me put it differently: think of the heart as a pump.", true);
    await settle();
    expect(r.board.placed).toEqual([{ id: "s2", at: { relation: "right_of", of: { id: "s1" } } }]);
    expect(r.board.items()[1]).toMatchObject({ id: "s2", takeOf: "s1", take: 1 });
    expect(r.board.titles()).toEqual(["Blood flow", "Heart", "s1->s2 (or)"]);
    expect(r.board.revealed.at(-1)).toEqual(["s1", "s2", "s3"]); // framed with its original
    r.s.undo();
    expect(r.board.titles()).toEqual(["Blood flow"]);
  });

  it("a take named by a ref can be used later in the answer; no room for the 'or' link: the take still stands", async () => {
    const r = rig([ok({ ...takePlan("s1", heart), steps: [{ do: "draw", item: heart, ref: "t" }, { do: "animate", target: { ref: "t" }, motion: "pulse" }] })]);
    onBoard(r, diagram("Blood flow"));
    r.board.noLinks = true;
    r.s.onFinal("Put differently, a beating heart.", true);
    await settle();
    expect(r.board.titles()).toEqual(["Blood flow", "Heart"]);
    expect(r.board.ops).toEqual(["pulse s2"]);
  });

  it("right blocked: below; the model's own placement (even inside) is never used for a take", async () => {
    const r = rig([ok({ ...takePlan("s1", heart), steps: [{ do: "draw", item: heart, at: { relation: "inside", of: { id: "s1" } } }] })]);
    onBoard(r, diagram("Blood flow"));
    r.board.side = "below";
    r.s.onFinal("In other words, a pump.", true);
    await settle();
    expect(r.board.placed[0]!.at).toEqual({ relation: "below", of: { id: "s1" } });
  });

  it("a copy in the same form is dropped; the rest of the answer still runs", async () => {
    const r = rig([ok({ ...takePlan("s1", diagram("Again")), steps: [{ do: "draw", item: diagram("Again") }, { do: "animate", target: { id: "s1" }, motion: "point" }] })]);
    onBoard(r, diagram("Blood flow"));
    r.s.onFinal("Let me put it differently.", true);
    await settle();
    expect(r.board.titles()).toEqual(["Blood flow"]);
    expect(r.board.ops).toEqual(["highlight s1"]);
  });

  it("a third take replaces the newest: erase plus draw, one undo step that brings take 2 back", async () => {
    const sketch: Item = { kind: "shape", shape: "circle", title: "Pump" };
    const r = rig([ok(takePlan("s1", heart)), ok(takePlan("s1", sketch)), ok(takePlan("s1", { kind: "doodle", doodle: "lungs", title: "Lungs" }))]);
    onBoard(r, diagram("Blood flow"));
    for (const line of ["Put differently, a heart.", "Or think of a pump.", "Or think of lungs."]) {
      r.s.onFinal(line, true);
      await settle();
    }
    const takes = r.board.items().filter((b) => b.takeOf === "s1").map((b) => `${b.title}:${b.take}`);
    expect(takes).toEqual(["Heart:1", "Lungs:2"]);
    r.s.undo();
    expect(r.board.items().filter((b) => b.takeOf === "s1").map((b) => `${b.title}:${b.take}`)).toEqual(["Heart:1", "Pump:2"]);
  });

  it("erasing the original by voice erases its takes too, in one undo step", async () => {
    const r = rig([ok(takePlan("s1", heart)), ok(plan(0.95, { do: "erase", what: "it", target: { id: "s1" } }))]);
    onBoard(r, diagram("Blood flow"));
    r.s.onFinal("Put differently, a heart.", true);
    await settle();
    r.s.onFinal("Chalkify, erase the blood flow.", true);
    await settle();
    expect(r.board.titles().filter((t) => !t.includes("->"))).toEqual([]); // the real board takes the link with them
    r.s.undo();
    expect(r.board.titles().sort()).toEqual(["Blood flow", "Heart", "s1->s2 (or)"].sort());
  });

  it("no camera on a take unless it is an order to the board", async () => {
    const zoom: Step = { do: "camera", op: "zoom_in" };
    const r = rig([ok({ ...takePlan("s1", heart, { to: "teaching" }), steps: [{ do: "draw", item: heart }, zoom] }), ok({ ...takePlan("s1", { kind: "shape", shape: "star", title: "Star" }, { to: "board" }), steps: [{ do: "draw", item: { kind: "shape", shape: "star", title: "Star" } }, zoom] })]);
    onBoard(r, diagram("Blood flow"));
    r.s.onFinal("Put differently, a heart.", true);
    await settle();
    expect(r.board.ops).not.toContain("zoom_in");
    r.s.onFinal("Chalkify, draw it as a star and zoom in.", true);
    await settle();
    expect(r.board.ops).toContain("zoom_in");
  });

  it("the original gone meanwhile: drawn as an ordinary drawing, no link; a take that fails to draw draws no link", async () => {
    const r = rig([ok(takePlan("s9", heart)), ok(takePlan("s1", { kind: "shape", shape: "star", title: "Star" }))]);
    onBoard(r, diagram("Blood flow"));
    r.s.onFinal("Put differently, a heart.", true);
    await settle();
    expect(r.board.titles()).toEqual(["Blood flow", "Heart"]);
    expect(r.board.placed).toEqual([]);
    r.board.failNext = true;
    r.s.onFinal("Or a star.", true);
    await settle();
    expect(r.board.titles()).toEqual(["Blood flow", "Heart"]);
  });
});

describe("BoardSession: callbacks and clean-board limits", () => {
  const diagram = (title: string, n = 2): Item => ({ kind: "diagram", title, nodes: Array.from({ length: n }, (_, i) => ({ id: `n${i}`, label: `${title} ${i}` })), edges: [] });
  /** A diagram at `x` (100 x 100), listing its nodes as parts, on screen unless `off`. */
  const put = (r: ReturnType<typeof rig>, title: string, x: number, o: { off?: boolean; n?: number; w?: number; h?: number } = {}) => {
    const item = diagram(title, o.n);
    const id = r.board.create(item)!;
    Object.assign(r.board.list.find((y) => y.id === id)!, { parts: item.kind === "diagram" ? item.nodes.map((n) => ({ id: n.id, label: n.label })) : [], box: { x, y: 0, w: o.w ?? 100, h: o.h ?? 100 }, inView: !o.off });
    return id;
  };
  const point = (id: string): Step => ({ do: "animate", target: { id }, motion: "point" });
  const link = (a: string, b: string, label?: string): Step => ({ do: "connect", from: { id: a }, to: { id: b }, ...(label ? { label } : {}) });
  const recall = (of: string, ...steps: Step[]): Plan => ({ ...plan(0.9, ...steps), recalls: { id: of } });

  it("on screen: ring it; a link to the newest only when the speaker linked them", async () => {
    const r = rig([ok(recall("s1", point("s1"))), ok(recall("s1", point("s1"), link("s2", "s1", "uses")))]);
    put(r, "Cell", 0);
    put(r, "Energy", 300);
    r.s.onFinal("Remember the cell from earlier?", true);
    await settle();
    expect(r.board.ops).toEqual(["highlight s1"]);
    expect(r.board.titles()).toEqual(["Cell", "Energy"]);
    r.s.onFinal("The energy uses the cell.", true);
    await settle();
    expect(r.board.titles()).toEqual(["Cell", "Energy", "s2->s1 uses"]);
  });

  it("on screen with no point from the model: the board rings it anyway", async () => {
    const r = rig([ok(recall("s1", { do: "draw", item: note("ATP") }))]);
    put(r, "Cell", 0);
    r.s.onFinal("Remember the cell? It makes ATP.", true);
    await settle();
    expect(r.board.ops).toContain("highlight s1");
  });

  it("off screen: a small copy beside the newest, plus one link; the model's point and link go to the copy, not the camera", async () => {
    const r = rig([ok(recall("s1", point("s1"), link("s2", "s1"), { do: "draw", item: note("ATP") }))]);
    put(r, "Cell", -5000, { off: true });
    put(r, "Energy", 300);
    r.s.onFinal("Like the cell we saw at the start, which makes ATP.", true);
    await settle();
    expect(r.board.ops).toEqual(["copy s1 by s2", "highlight s3"]);
    expect(r.board.items()[2]).toMatchObject({ id: "s3", copyOf: "s1" });
    expect(r.board.titles()).toEqual(["Cell", "Energy", "Cell", "s2->s3", "ATP"]);
    expect(r.s.state.activity!.did[0]).toEqual({ k: "copied", what: "Cell" });
    expect(r.board.ops.some((o) => o.startsWith("zoom"))).toBe(false);
    r.s.undo();
    expect(r.board.titles()).toEqual(["Cell", "Energy"]); // one undo: copy, link and note
  });

  it("the copy can't be made: the plan runs as the model gave it", async () => {
    const r = rig([ok(recall("s1", point("s1")))]);
    put(r, "Cell", -5000, { off: true });
    put(r, "Energy", 300);
    r.board.failNext = true;
    r.s.onFinal("Like the cell.", true);
    await settle();
    expect(r.board.ops).toEqual(["highlight s1"]);
  });

  it("off screen with no link from the model: the board adds one between the newest and the copy", async () => {
    const r = rig([ok(recall("s1", point("s1")))]);
    put(r, "Cell", -5000, { off: true });
    put(r, "Energy", 300);
    r.s.onFinal("Like the cell.", true);
    await settle();
    expect(r.board.titles()).toEqual(["Cell", "Energy", "Cell", "s2->s3"]);
  });

  it("a copy over 25% of the visible board: falls back to ringing the original", async () => {
    const r = rig([ok(recall("s1", point("s1")))]);
    put(r, "Cell", -5000, { off: true, w: 2500, h: 2500 }); // its copy would be 1000 x 1000 on a 1000 x 800 view
    put(r, "Energy", 300);
    r.s.onFinal("Like the cell.", true);
    await settle();
    expect(r.board.ops).toEqual(["highlight s1"]);
  });

  it("on screen but the link would cross two drawings: a copy is brought instead", async () => {
    const r = rig([ok(recall("s1", point("s1"), link("s4", "s1")))]);
    put(r, "Cell", 0);
    put(r, "Wall", 200);
    put(r, "Door", 400);
    put(r, "Energy", 600);
    r.s.onFinal("And energy goes back to the cell.", true);
    await settle();
    expect(r.board.ops[0]).toBe("copy s1 by s4");
    expect(r.board.titles().at(-1)).toBe("s4->s5");
  });

  it("a recall of a copy is a recall of its original; a copy whose original is gone stands for itself", async () => {
    const r = rig([ok(recall("s2", point("s2"))), ok(recall("s3", point("s3")))]);
    put(r, "Cell", 0);
    const c = r.board.create(diagram("Cell"), undefined, { copyOf: "s1" })!;
    Object.assign(r.board.list.find((y) => y.id === c)!, { box: { x: 300, y: 0, w: 40, h: 40 }, inView: true });
    r.s.onFinal("Remember the cell.", true);
    await settle();
    expect(r.board.ops).toEqual(["highlight s1"]);
    const c2 = r.board.create(diagram("Lost"), undefined, { copyOf: "gone" })!;
    Object.assign(r.board.list.find((y) => y.id === c2)!, { box: { x: 600, y: 0, w: 40, h: 40 }, inView: true });
    r.s.onFinal("Remember the lost one.", true);
    await settle();
    expect(r.board.ops.at(-1)).toBe("highlight s3");
  });

  it("a recall that is not on the board, or with nothing else to copy beside: just the model's steps", async () => {
    const r = rig([ok(recall("s9", point("s1"))), ok(recall("s1", point("s1")))]);
    put(r, "Cell", -5000, { off: true });
    r.s.onFinal("Remember?", true);
    await settle();
    expect(r.board.ops).toEqual(["highlight s1"]);
    r.s.onFinal("Remember the cell?", true); // off screen, but nothing to copy it beside: ring it
    await settle();
    expect(r.board.ops).toEqual(["highlight s1", "highlight s1"]);
  });

  it("a copy is never grown: add_to on it grows its original; a copy whose original is gone stands for itself", async () => {
    const r = rig([ok(plan(0.9, { do: "add_to", target: { id: "s2" }, nodes: [{ id: "x", label: "mitochondria" }], edges: [] })), ok(plan(0.9, { do: "add_to", target: { id: "s3" }, nodes: [{ id: "x", label: "y" }], edges: [] }))]);
    put(r, "Cell", 0);
    r.board.create(diagram("Cell"), undefined, { copyOf: "s1" });
    r.s.onFinal("The cell also has mitochondria.", true);
    await settle();
    expect(r.board.ops).toEqual(["add_to s1"]);
    r.board.create(diagram("Lost"), undefined, { copyOf: "gone" });
    r.s.onFinal("It has a y.", true);
    await settle();
    expect(r.board.ops).toEqual(["add_to s1", "add_to s3"]);
  });

  it("limits on every link: a second link to the same pair, a fourth drawing in a cluster, and a link crossing two drawings are left out and said", async () => {
    const r = rig([ok(plan(0.9, link("s1", "s2"))), ok(plan(0.9, link("s2", "s1", "again"))), ok(plan(0.9, link("s2", "s3"))), ok(plan(0.9, link("s3", "s4"))), ok(plan(0.9, link("s7", "s10")))]);
    for (const [i, t] of ["A", "B", "C", "D"].entries()) put(r, t, i * 1000);
    r.s.onFinal("A to B.", true);
    await settle();
    r.s.onFinal("B to A again.", true);
    await settle();
    expect(r.s.state.activity!.did).toEqual([{ k: "repeat" }]);
    r.s.onFinal("B to C.", true);
    await settle();
    r.s.onFinal("C to D.", true);
    await settle();
    expect(r.s.state.activity!.did).toEqual([{ k: "kept_clean" }]);
    for (const [i, t] of ["E", "F", "G", "H"].entries()) put(r, t, i * 200 + 10_000); // s7 to s10 (s5, s6 are arrows)
    r.s.onFinal("E to H.", true);
    await settle();
    expect(r.s.state.activity!.did).toEqual([{ k: "kept_clean" }]);
    expect(r.board.titles().filter((t) => t.includes("->"))).toEqual(["s1->s2", "s2->s3"]);
  });

  it("growth past 8 nodes: a new diagram, linked once; one undo takes all of it", async () => {
    const nodes = Array.from({ length: 4 }, (_, i) => ({ id: `k${i}`, label: `new ${i}` }));
    const r = rig([ok(plan(0.9, { do: "add_to", target: { id: "s1" }, nodes, edges: [] }))]);
    put(r, "Cell", 0, { n: 6 });
    r.s.onFinal("It also has four more things.", true);
    await settle();
    expect(r.board.ops).toEqual(["add_to s1"]);
    expect(r.board.titles()).toEqual(["Cell + new 0, new 1", "new 2, new 3", "s1->s2"]);
    r.s.undo();
    expect(r.board.titles()).toEqual(["Cell"]);
  });

  it("no camera on a callback unless it is an order to the board", async () => {
    const r = rig([ok({ ...recall("s1", point("s1"), { do: "camera", op: "zoom_in" }), to: "teaching" })]);
    put(r, "Cell", 0);
    r.s.onFinal("Remember the cell.", true);
    await settle();
    expect(r.board.ops).toEqual(["highlight s1"]);
  });

  it("the board list sent to the model never carries boxes or arrow ends", async () => {
    const r = rig();
    put(r, "Cell", 0);
    put(r, "Energy", 300);
    r.board.connect({ id: "s1" }, { id: "s2" });
    r.s.onFinal("go on.", true);
    await settle();
    for (const b of r.calls[0]!.board) { expect(b.box).toBeUndefined(); expect(b.ends).toBeUndefined(); }
  });
});

describe("BoardSession: corrections (lessons only)", () => {
  const fix = (wrong: string, right: string, at?: string): Step => ({ do: "draw", item: { kind: "correction", wrong, right }, ...(at ? { at: { relation: "right_of", of: { id: at } } } : {}) });
  const said = "Force is mass over acceleration.";

  it("a sure correction of words actually said is drawn right of the drawing it is about; Z takes it back", async () => {
    const r = rig([ok(plan(0.95, fix("mass over acceleration", "F = m a", "s1")))]);
    r.board.create(formula("Newton"));
    r.s.onFinal(said, true);
    await settle();
    expect(r.board.titles()).toEqual(["Newton", "mass over acceleration → F = m a"]);
    expect(r.board.placed).toEqual([{ id: "s2", at: { relation: "right_of", of: { id: "s1" } } }]);
    r.s.undo();
    expect(r.board.titles()).toEqual(["Newton"]);
  });

  it("sure 0.89 is not sure enough; the rest of the answer still runs", async () => {
    const r = rig([ok(plan(0.89, fix("mass over acceleration", "F = m a"), { do: "draw", item: note("Force") }))]);
    r.s.onFinal(said, true);
    await settle();
    expect(r.board.titles()).toEqual(["Force"]);
  });

  it("never in a demo", async () => {
    const r = rig([ok(plan(0.95, fix("mass over acceleration", "F = m a")))]);
    r.s.setPack("chalkify");
    r.s.onFinal(said, true);
    await settle();
    expect(r.board.titles()).toEqual([]);
  });

  it("wrong must be words they said (FRESH or RECENT)", async () => {
    const r = rig([ok(plan(0.95, fix("photosynthesis", "x"))), ok(plan(0.95, fix("acceleration", "F = m a")))]);
    r.s.onFinal(said, true);
    await settle();
    expect(r.board.titles()).toEqual([]);
    r.s.onFinal("And so on.", true); // FRESH no longer says it, RECENT still does
    await settle();
    expect(r.board.titles()).toEqual(["acceleration → F = m a"]);
  });

  it("at most one per 2 minutes, one per answer, never the same fact twice", async () => {
    const r = rig([
      ok(plan(0.95, fix("acceleration", "F = m a"), fix("mass", "m"))),
      ok(plan(0.95, fix("1945", "1947"))),
      ok(plan(0.95, fix("acceleration", "F = m a"))),
      ok(plan(0.95, fix("1945", "1947"))),
    ]);
    r.s.onFinal(said, true);
    await settle();
    expect(r.board.titles()).toEqual(["acceleration → F = m a"]);
    r.s.onFinal("India became independent in 1945.", true);
    await settle();
    expect(r.board.titles()).toHaveLength(1); // within 120 s
    await r.advance(SESSION.correctEveryMs);
    r.s.onFinal(said, true);
    await settle();
    expect(r.board.titles()).toHaveLength(1); // the same fact again
    r.s.onFinal("India became independent in 1945.", true);
    await settle();
    expect(r.board.titles()).toEqual(["acceleration → F = m a", "1945 → 1947"]);
  });

  it("never when the speech frames it as a misconception or a test (now or in RECENT); the rest runs", async () => {
    const seasons = "we have seasons because the Earth gets closer to the Sun";
    const r = rig([ok(plan(0.95, fix("Earth gets closer", "the tilt makes seasons"), { do: "draw", item: note("Seasons") })), ok(plan(0.95, fix("Earth gets closer", "the tilt makes seasons")))]);
    r.s.onFinal(`A common mistake is to say ${seasons}.`, true);
    await settle();
    expect(r.board.titles()).toEqual(["Seasons"]);
    r.s.onFinal(`So ${seasons}.`, true); // RECENT still has the framing
    await settle();
    expect(r.board.titles()).toEqual(["Seasons"]);
  });

  it.each([
    "Students often think heavier things fall faster.", "Many people believe it.", "That is a myth.", "A big misconception here.",
    "It's wrong to say the sun goes round us.", "Spot my mistake in this one.", "Is that right, class?", "True or false: bats are blind.",
  ])("framed: %s", (s) => expect(framed(s)).toBe(true));

  it.each(["The heart has four chambers.", "Force is mass over acceleration.", "People walked here in 1900."])("not framed: %s", (s) => expect(framed(s)).toBe(false));

  it("never in the same answer as an erase or a camera step: the correction goes, the rest runs", async () => {
    const r = rig([ok(plan(0.95, fix("acceleration", "F = m a"), { do: "camera", op: "zoom_in" })), ok(plan(0.95, fix("acceleration", "F = m a"), { do: "erase", what: "all" }))]);
    r.board.create(note("x"));
    r.s.onFinal(`Chalkify zoom in. ${said}`, true);
    await settle();
    expect(r.board.ops).toEqual(["zoom_in"]);
    expect(r.board.titles()).toEqual(["x"]);
    r.s.onFinal(`Erase the board. ${said}`, true);
    await settle();
    expect(r.board.titles()).toEqual([]);
  });

  it("'leave it', 'that's fine', 'I meant that' take it back within 20 s; Z brings it back", async () => {
    const r = rig([ok(plan(0.95, fix("acceleration", "F = m a")))]);
    r.s.onFinal(said, true);
    await settle();
    await r.advance(SESSION.takeBackMs - 1000);
    r.s.onFinal("No, leave it.", true);
    await settle();
    expect(r.board.titles()).toEqual([]);
    expect(r.s.state.activity).toMatchObject({ said: "No, leave it.", did: [{ k: "took_back" }] });
    expect(r.decide).toHaveBeenCalledTimes(1); // no model call for it
    r.s.undo();
    expect(r.board.titles()).toEqual(["acceleration → F = m a"]);
  });

  it("after 20 s, or with no correction, those words are ordinary speech for the model", async () => {
    const r = rig([ok(NOTHING), ok(plan(0.95, fix("acceleration", "F = m a"))), ok(NOTHING)]);
    r.s.onFinal("That's fine.", true); // no correction yet
    await settle();
    expect(r.decide).toHaveBeenCalledTimes(1);
    r.s.onFinal(said, true);
    await settle();
    expect(r.board.titles()).toHaveLength(1);
    await r.advance(SESSION.takeBackMs + 1);
    r.s.onFinal("I meant that.", true);
    await settle();
    expect(r.decide).toHaveBeenCalledTimes(3);
    expect(r.board.titles()).toHaveLength(1); // still there
  });

  it("take_back run directly with no live correction does nothing", () => {
    const r = rig();
    r.board.create(note("x"));
    r.s.runCommand("take_back");
    expect(r.board.titles()).toEqual(["x"]);
    expect(r.s.state.activity).toBeNull();
  });

  it("a correction taken back by Z first: 'leave it' then is ordinary speech", async () => {
    const r = rig([ok(plan(0.95, fix("acceleration", "F = m a"))), ok(NOTHING)]);
    r.s.onFinal(said, true);
    await settle();
    r.s.undo();
    r.s.onFinal("Leave it.", true);
    await settle();
    expect(r.decide).toHaveBeenCalledTimes(2);
  });
});

describe("BoardSession: roadmap coverage", () => {
  const holder = (r: Roadmap) => {
    const h = { value: r, sets: 0, get: () => h.value, set: (x: Roadmap) => { h.value = x; h.sets++; } };
    return h;
  };
  const roadmapRig = (r: Roadmap, answers: DecideResult[]) => {
    const c = fakeClock();
    const board = new FakeBoard();
    const calls: DecideContext[] = [];
    const h = holder(r);
    const s = new BoardSession({ decide: async (ctx) => { calls.push(ctx); return answers.shift() ?? ok(NOTHING); }, board, clock: c.clock, roadmap: h });
    return { s, board, calls, h, ...c };
  };
  const water = fromOutline("Water", "Evaporation\nCondensation\nRain");
  const st = (r: Roadmap) => r.items.map((i) => `${i.title}:${i.state}`);

  it("every call carries the ROADMAP list; none when it is empty", async () => {
    const r = roadmapRig(water, []);
    r.s.onFinal("Hello.", true);
    await settle();
    expect(r.calls[0]!.roadmap).toEqual([{ id: "r1", title: "Evaporation", state: "todo" }, { id: "r2", title: "Condensation", state: "todo" }, { id: "r3", title: "Rain", state: "todo" }]);
    const e = roadmapRig(EMPTY, []);
    e.s.onFinal("Hello.", true);
    await settle();
    expect(e.calls[0]!.roadmap).toBeUndefined();
  });

  it("said in other words (analyze covers, sure 0.6+) covers it, even with nothing drawn; Z undoes the cover", async () => {
    const r = roadmapRig(water, [ok({ ...plan(0.8, { do: "animate", target: { id: "s1" }, motion: "point" }), covers: ["r2"] })]);
    r.board.create(note("Cloud"));
    r.s.onFinal("The vapour cools into tiny droplets.", true);
    await settle();
    expect(st(r.h.value)).toEqual(["Evaporation:todo", "Condensation:now", "Rain:todo"]);
    r.s.undo();
    expect(st(r.h.value)).toEqual(["Evaporation:todo", "Condensation:todo", "Rain:todo"]);
    expect(r.board.titles()).toEqual(["Cloud"]); // only the cover was taken back
  });

  it("the title said while drawing covers it; the topic picture under a heading and a heading alone cover nothing they weren't asked to", async () => {
    const r = roadmapRig(water, [
      ok(plan(0.9, { do: "draw", item: note("The water cycle", "heading") }, { do: "draw", item: { kind: "doodle", doodle: "water-cycle", title: "Rain and evaporation" } })),
      ok(plan(0.9, { do: "draw", item: { kind: "diagram", title: "Rain", nodes: [{ id: "c", label: "cloud" }, { id: "r", label: "rain" }], edges: [] } })),
    ]);
    r.s.onFinal("Today: the water cycle, with evaporation and rain.", true);
    await settle();
    expect(st(r.h.value).slice(0, 3)).toEqual(["Evaporation:todo", "Condensation:todo", "Rain:todo"]);
    r.s.onFinal("Rain falls from the clouds.", true);
    await settle();
    expect(st(r.h.value).slice(0, 3)).toEqual(["Evaporation:todo", "Condensation:todo", "Rain:now"]);
  });

  it("a heading or diagram that matches no item is added; a take or a split diagram adds nothing", async () => {
    const r = roadmapRig(water, [
      ok(plan(0.9, { do: "draw", item: note("Clouds", "heading") })),
      ok(plan(0.9, { do: "draw", item: { kind: "diagram", title: "Weather fronts", nodes: [{ id: "a", label: "warm" }, { id: "b", label: "cold" }], edges: [] } })),
      ok({ ...plan(0.9, { do: "draw", item: { kind: "doodle", doodle: "heart", title: "Pump idea" } }), retakeOf: { id: "s2" } }),
    ]);
    r.s.onFinal("Next, clouds.", true);
    await settle();
    r.s.onFinal("Warm and cold air meet.", true);
    await settle();
    expect(addedItems(r.h.value).map((i) => i.title)).toEqual(["Clouds", "Weather fronts"]);
    r.board.list[1]!.parts = [{ id: "a", label: "warm" }, { id: "b", label: "cold" }];
    r.s.onFinal("Put differently, a pump.", true);
    await settle();
    expect(addedItems(r.h.value).map((i) => i.title)).toEqual(["Clouds", "Weather fronts"]);
  });

  it("an unsure answer covers nothing; a roadmap left unchanged makes no undo step", async () => {
    const r = roadmapRig(water, [ok({ ...plan(0.55, { do: "animate", target: { id: "s1" }, motion: "point" }), covers: ["r1"] })]);
    r.board.create(note("x"));
    r.s.onFinal("Maybe evaporation.", true);
    await settle();
    expect(r.h.sets).toBe(0);
    expect(r.s.undo()).toBe(false); // no undo step was made for a cover that never happened
  });

  it("a demo: the topic's cue covers its item, with no model call needed", async () => {
    const r = roadmapRig(fromTopics("Chalkify", ["How it listens"]), []);
    r.s.setPack("chalkify", { names: [], closing: { product: "Chalkify", brand: "#3B3FD8", cta: "Try it", cues: [], topics: [{ title: "How it listens", cues: ["it listens"], part: "talk" }] } });
    r.s.onFinal("So how it listens: the mic streams audio.", true);
    expect(st(r.h.value)).toEqual(["How it listens:now"]);
  });
});

describe("BoardSession: a pack made in setup, and the drawn-live log", () => {
  it("an inline pack is sent whole with every decide, instead of by name", async () => {
    const r = rig();
    const pack = { schema: 1, product: { name: "Chalkify" } };
    r.s.setPack("inline", { names: [] }, pack);
    r.s.onFinal("Hello.", true);
    await settle();
    expect(r.calls[0]!.inlinePack).toEqual(pack);
    expect(r.calls[0]!.pack).toBeUndefined();
    r.s.setPack("chalkify", { names: [] });
    r.s.onFinal("Again.", true);
    await settle();
    expect([r.calls[1]!.pack, r.calls[1]!.inlinePack]).toEqual(["chalkify", undefined]);
  });

  it("in a demo, what a drawing shows that the pack didn't have is logged: diagram nodes, pictures, sketches; never words or known parts", async () => {
    const c = fakeClock();
    const board = new FakeBoard();
    const live: unknown[] = [];
    const answers = [ok(plan(0.9,
      { do: "draw", item: { kind: "diagram", title: "Flow", nodes: [{ id: "b", label: "Browser", icon: "browser" }, { id: "r", label: "Redis", icon: "database" }, { id: "q", label: "Queue" }], edges: [] } },
      { do: "draw", item: { kind: "doodle", doodle: "heart", title: "Heart" } },
      { do: "draw", item: { kind: "sketch", title: "Smart pen", sketch: { w: 1, h: 1, parts: [] } as never } },
      { do: "draw", item: note("just words") },
    ))];
    const s = new BoardSession({ decide: async () => answers.shift()!, board, clock: c.clock, onDrawnLive: (e) => live.push(e) });
    s.setPack("inline", { names: [{ label: "Browser", aliases: ["the page"] }] });
    s.onFinal("The browser talks to Redis through a queue.", true);
    await settle();
    expect(live).toEqual([
      { words: "The browser talks to Redis through a queue.", title: "Redis", picture: "database", at: 1000 },
      { words: "The browser talks to Redis through a queue.", title: "Queue", at: 1000 },
      { words: "The browser talks to Redis through a queue.", title: "Heart", picture: "heart", at: 1000 },
      { words: "The browser talks to Redis through a queue.", title: "Smart pen", at: 1000 },
    ]);
  });

  it("not in a demo, or with nobody listening: nothing is logged", async () => {
    const r = rig([ok(draw(0.9, { kind: "doodle", doodle: "heart", title: "Heart" }))]);
    r.s.onFinal("The heart.", true);
    await settle();
    const c = fakeClock();
    const s = new BoardSession({ decide: async () => ok(draw(0.9, { kind: "doodle", doodle: "heart", title: "Heart" })), board: new FakeBoard(), clock: c.clock });
    s.setPack("inline");
    s.onFinal("The heart.", true);
    await settle();
    expect(r.board.titles()).toEqual(["Heart"]);
  });
});

describe("BoardSession: misheard words", () => {
  it("a word fix is kept for the talk: relabels what is already written, goes with every call, and reaches the page", async () => {
    const fix = (wrong: string, right: string, ...steps: Step[]): Plan => ({ ...plan(0.85, ...steps), fixes: [{ wrong, right }] });
    const r = rig([
      ok(draw(0.9, note("How to make polyogre", "heading"))),
      // The model fixes the word but forgets the heading: the session relabels it anyway.
      ok(fix("polyogre", "Puliyogare")),
      ok(NOTHING),
      // A later fix of the same wrong word wins; another word is added after it.
      ok({ ...plan(0.85), fixes: [{ wrong: "polyogre", right: "Puliyogare rice" }, { wrong: "tamrind", right: "tamarind" }] }),
      ok(NOTHING),
    ]);
    r.s.onFinal("We will learn how to make polyogre.", true);
    await settle();
    r.s.onFinal("No, it's not polyogre, fix that word.", true);
    await settle();
    expect(r.board.titles()).toEqual(["How to make Puliyogare"]);
    expect(r.s.state.words).toEqual(["Puliyogare"]);
    r.s.onFinal("Polyogre is made with rice.", true);
    await settle();
    expect(r.calls[2]!.spellings).toEqual([{ wrong: "polyogre", right: "Puliyogare" }]);
    r.s.onFinal("Correct those words.", true);
    await settle();
    r.s.onFinal("Next.", true);
    await settle();
    expect(r.calls[4]!.spellings).toEqual([{ wrong: "polyogre", right: "Puliyogare rice" }, { wrong: "tamrind", right: "tamarind" }]);
    expect(r.s.state.words).toEqual(["Puliyogare rice", "tamarind"]);
    // The first call of a talk has no spellings at all.
    expect(r.calls[0]!.spellings).toBeUndefined();
  });
});

describe("BoardSession: annotate (a label on what is already drawn)", () => {
  const leafRow = (b: FakeBoard) => { b.list.push({ id: "leaf", kind: "doodle", title: "Leaf", item: { kind: "doodle", doodle: "leaf", title: "Leaf" }, parts: [{ id: "blade", label: "leaf blade" }] }); };
  const note = (target: Step extends infer _ ? { id: string; part?: string } : never, label: string, spot?: "bottom"): Step => ({ do: "annotate", target, label, ...(spot ? { spot } : {}) });

  it("labels the drawing, a part or the speaker's ink; one undo takes the labels back; the log says what was labelled", async () => {
    const r = rig([ok(plan(0.9, note({ id: "leaf" }, "veins"), note({ id: "leaf", part: "blade" }, "stomata", "bottom"), note({ id: "ink1" }, "sun")))]);
    leafRow(r.board);
    r.board.inkList = [{ id: "ink1", where: "top left" }];
    r.s.onFinal("these are the veins, the stomata, and my sun.", true);
    await settle();
    expect(r.board.ops).toEqual(["annotate leaf veins", "annotate leaf.blade stomata @bottom", "annotate ink1 sun"]);
    expect(r.board.items()).toEqual([expect.objectContaining({ id: "leaf", notes: ["veins", "stomata"] })]);
    expect(r.board.ink()).toEqual([{ id: "ink1", where: "top left", notes: ["sun"] }]);
    expect(r.s.state.activity?.did).toEqual([{ k: "labelled", what: "veins on Leaf" }, { k: "labelled", what: "stomata on blade" }, { k: "labelled", what: "sun on your drawing" }]);
    // The camera frames each label with what it labels, so the drawing is never cut off.
    expect(r.board.revealed.at(-1)).toEqual(expect.arrayContaining(["leaf", "ink1"]));
    expect(r.s.undo()).toBe(true);
    expect(r.board.items()[0]!.notes).toBeUndefined();
    expect(r.board.ink()[0]!.notes).toBeUndefined();
  });

  it("the ink on screen and the labels are sent with every call", async () => {
    const r = rig();
    leafRow(r.board);
    r.board.list.push({ id: "n", kind: "shape", title: "veins on leaf", item: { kind: "shape", shape: "arrow", title: "note veins" }, noteOn: "leaf", label: "veins" });
    r.board.inkList = [{ id: "ink1", where: "middle" }];
    r.s.onFinal("and here is the stem.", true);
    await settle();
    expect(r.calls[0]!.ink).toEqual([{ id: "ink1", where: "middle" }]);
    expect(r.calls[0]!.board).toEqual([expect.objectContaining({ id: "leaf", notes: ["veins"] })]);
    // No ink: no ink list.
    r.board.inkList = [];
    r.s.onFinal("and the roots.", true);
    await settle();
    expect(r.calls[1]).not.toHaveProperty("ink");
  });

  it("already labelled (a part with those words, or a label): it points at it instead of writing it twice", async () => {
    const r = rig([ok(plan(0.9, note({ id: "leaf" }, "Leaf Blade"), note({ id: "leaf" }, "veins"))), ok(plan(0.9, note({ id: "leaf" }, "VEINS!"))), ok(plan(0.9, note({ id: "ink1" }, "sun"))), ok(plan(0.9, note({ id: "ink1" }, "sun")))]);
    leafRow(r.board);
    r.board.inkList = [{ id: "ink1", where: "middle" }];
    r.s.onFinal("this is the leaf blade, with its veins.", true);
    await settle();
    expect(r.board.ops).toEqual(["highlight leaf.blade", "annotate leaf veins"]);
    r.s.onFinal("the veins again.", true);
    await settle();
    expect(r.board.ops.at(-1)).toBe("highlight leaf");
    expect(r.s.state.activity?.did).toEqual([{ k: "animated", what: "Leaf", motion: "point" }]);
    r.s.onFinal("my sun.", true);
    await settle();
    r.s.onFinal("my sun again.", true);
    await settle();
    // Their ink can't be ringed by this fake: said plainly instead.
    expect(r.board.ops.slice(-2)).toEqual(["annotate ink1 sun", "highlight ink1"]);
    expect(r.s.state.activity?.did).toEqual([{ k: "repeat" }]);
  });

  it("a drawing with NOTES.perDrawing labels takes no more (kept clean); a gone target is missing; a refused one failed", async () => {
    const many = Array.from({ length: NOTES.perDrawing + 1 }, (_, i) => note({ id: "leaf" }, `part ${i}`));
    const r = rig([ok(plan(0.9, ...many)), ok(plan(0.9, note({ id: "gone" }, "x"))), ok(plan(0.9, { do: "annotate", target: { ref: "nope" }, label: "x" }))]);
    leafRow(r.board);
    r.s.onFinal("part 0 part 1 part 2 part 3 part 4 part 5 part 6.", true);
    await settle();
    expect(r.board.items()[0]!.notes).toHaveLength(NOTES.perDrawing);
    expect(r.s.state.activity?.did.at(-1)).toEqual({ k: "kept_clean" });
    r.s.onFinal("label x.", true);
    await settle();
    expect(r.s.state.activity?.did).toEqual([{ k: "failed" }]);
    r.s.onFinal("label x again.", true);
    await settle();
    expect(r.s.state.activity?.did).toEqual([{ k: "missing" }]);
  });
});

describe("BoardSession: code, and running it", () => {
  const LINES = ["s = []", "s.append(3)", "s.pop()"];
  const code = (title = "Stack", lines = LINES): Item => ({ kind: "code", title, language: "Python", lines, notes: [] });
  const TRACE: Trace = { input: "push 3, pop", result: "empty", views: [{ id: "s", kind: "stack", label: "s" }], steps: [
    { line: 1, say: "empty", set: {} }, { line: 2, say: "3 on top", set: {} },
  ] };
  const writeAndRun = (sure = 0.9) => plan(sure, { do: "draw", ref: "c", item: code() }, { do: "animate", target: { ref: "c" }, motion: "run" });
  const runIt = (id = "s1") => plan(0.9, { do: "animate", target: { id, part: "l1" }, motion: "run" });
  /** A rig whose trace answers are held until the test lets them go. */
  function runRig(answers: DecideResult[], trace?: (r: TraceRequest) => Promise<Trace | null>) {
    const c = fakeClock();
    const board = new FakeBoard();
    const decide = vi.fn(async () => answers.shift() ?? ok(NOTHING));
    const s = new BoardSession({ decide, board, clock: c.clock, ...(trace ? { trace } : {}) });
    return { s, board, decide, ...c };
  }
  const held = () => {
    const waiting: ((t: Trace | null) => void)[] = [];
    const fn = vi.fn((r: TraceRequest) => { void r; return new Promise<Trace | null>((res) => waiting.push(res)); });
    return { fn, answer: (t: Trace | null) => waiting.shift()!(t), waiting };
  };

  it("writes the code, works out its run in the background, then starts it as its own undo step", async () => {
    const h = held();
    const r = runRig([ok(writeAndRun())], h.fn);
    r.s.onFinal("Write a stack in Python and run it with 3.", true);
    await settle();
    expect(r.s.state.activity!.did).toEqual([{ k: "drew", what: "Stack" }, { k: "tracing", what: "Stack" }]);
    expect(h.fn).toHaveBeenCalledWith({ language: "Python", lines: LINES, said: "Write a stack in Python and run it with 3." });
    h.answer(TRACE);
    await settle();
    expect(r.board.ops).toContain("run s1 2");
    expect(r.s.state.activity!.did).toEqual([{ k: "ran", what: "Stack (run)" }]);
    expect(r.board.revealed.at(-1)).toEqual(["s1"]);
    // Undo takes the run back first (the drawing as it was), then the drawing.
    r.s.undo();
    expect(r.board.titles()).toEqual(["Stack"]);
    r.s.undo();
    expect(r.board.titles()).toEqual([]);
  });

  it("sends what was said lately (the example), cut to its latest part", async () => {
    const h = held();
    const r = runRig([ok(NOTHING), ok(draw(0.9, code())), ok(runIt())], h.fn);
    r.s.onFinal("x".repeat(1600) + ".", true);
    await settle();
    r.s.onFinal("Here is a stack in Python code.", true);
    await settle();
    r.s.onFinal("Now trace it with 7.", true);
    await settle();
    const said = h.fn.mock.calls[0]![0].said;
    expect(said.length).toBe(TRACE_SAID);
    expect(said.endsWith("Here is a stack in Python code. Now trace it with 7.")).toBe(true);
  });

  it("says so when the run can't be worked out: no answer, a failed call, no trace service, or steps that don't fit", async () => {
    for (const how of ["null", "reject", "none", "unfit"] as const) {
      const r = runRig([ok(draw(0.9, code())), ok(runIt())], how === "none" ? undefined : async () => { if (how === "reject") throw new Error("down"); return how === "null" ? null : TRACE; });
      r.board.failRun = how === "unfit";
      r.s.onFinal("A stack in code.", true);
      await settle();
      r.s.onFinal("Run it.", true);
      await settle();
      expect(r.s.state.activity!.did, how).toEqual([{ k: "run_failed" }]);
      expect(r.board.ops.some((o) => o.startsWith("run ")), how).toBe(false);
      r.s.undo(); // nothing of the run to take back: the drawing goes
      expect(r.board.titles(), how).toEqual([]);
    }
  });

  it("asks once per drawing at a time; a drawing gone or changed meanwhile, or a closed board, is left alone", async () => {
    const h = held();
    const r = runRig([ok(draw(0.9, code())), ok(runIt()), ok(runIt())], h.fn);
    r.s.onFinal("A stack in code.", true);
    await settle();
    r.s.onFinal("Run it.", true);
    await settle();
    r.s.onFinal("Run it now.", true);
    await settle();
    expect(h.fn).toHaveBeenCalledTimes(1);
    expect(r.s.state.activity!.did).toEqual([{ k: "tracing", what: "Stack" }]);
    // Its code changed meanwhile (a redraw in place would do this): the old steps are not used.
    (r.board.list[0]!.item as Extract<Item, { kind: "code" }>).lines = ["x = 1"];
    h.answer(TRACE);
    await settle();
    expect(r.board.ops.some((o) => o.startsWith("run "))).toBe(false);
    expect(r.s.state.activity!.did).toEqual([{ k: "tracing", what: "Stack" }]);

    const gone = runRig([ok(draw(0.9, code())), ok(runIt())], h.fn);
    gone.s.onFinal("A stack in code.", true); await settle();
    gone.s.onFinal("Run it.", true); await settle();
    gone.s.undo();
    h.answer(TRACE); await settle();
    expect(gone.board.ops.some((o) => o.startsWith("run "))).toBe(false);

    const closed = runRig([ok(draw(0.9, code())), ok(runIt())], h.fn);
    closed.s.onFinal("A stack in code.", true); await settle();
    closed.s.onFinal("Run it.", true); await settle();
    closed.s.dispose();
    h.answer(TRACE); await settle();
    expect(closed.board.ops.some((o) => o.startsWith("run "))).toBe(false);
  });

  it("a run that changed nothing on the board adds no undo step", async () => {
    const r = runRig([ok(draw(0.9, code())), ok(runIt())], async () => TRACE);
    r.board.run = (t, trace) => { r.board.traces.set(t.id, trace); return true; }; // the drawing looks the same
    r.s.onFinal("A stack in code.", true); await settle();
    r.s.onFinal("Run it.", true); await settle();
    expect(r.s.state.activity!.did).toEqual([{ k: "ran", what: "Stack" }]);
    r.s.undo();
    expect(r.board.titles()).toEqual([]); // the undo took the drawing: there was no run step to take
  });

  it("runs again from the start, with no new call, when asked again; a run of something that is not code is missing", async () => {
    const trace = vi.fn(async () => TRACE);
    const r = runRig([ok(draw(0.9, code())), ok(runIt()), ok(runIt()), ok(runIt()), ok(draw(0.9, note("Heading"))), ok(runIt("s2")), ok(plan(0.9, { do: "animate", target: { ref: "nope" }, motion: "run" }))], trace);
    r.s.onFinal("A stack in code.", true); await settle();
    r.s.onFinal("Run it.", true); await settle();
    r.s.onFinal("Run that once more, step by step.", true); await settle();
    expect(trace).toHaveBeenCalledTimes(1);
    expect(r.board.ops).toContain("control s1 again");
    expect(r.s.state.activity!.did).toEqual([{ k: "run", c: "again" }]);
    r.board.stuck.add("again");
    r.s.onFinal("Again, run it from the top.", true); await settle();
    expect(r.s.state.activity!.did).toEqual([{ k: "failed" }]);
    r.s.onFinal("A heading.", true); await settle();
    r.s.onFinal("Run the heading.", true); await settle();
    expect(r.s.state.activity!.did).toEqual([{ k: "missing" }]);
    r.s.onFinal("Run the thing.", true); await settle();
    expect(r.s.state.activity!.did).toEqual([{ k: "missing" }]);
  });

  it("next step, step back, pause, play and replay steer the newest run (on screen first), without the model", async () => {
    const r = runRig([ok(draw(0.9, code("A"))), ok(runIt("s1")), ok(draw(0.9, code("B", ["y = 2", "y += 1"]))), ok(runIt("s2"))], async () => TRACE);
    for (const line of ["Code A.", "Run it.", "Code B.", "Run it."]) { r.s.onFinal(line, true); await settle(); }
    const calls = r.decide.mock.calls.length;
    for (const [said, c] of [["Next step.", "next"], ["Step back.", "back"], ["Pause.", "pause"], ["Play.", "play"], ["Replay it.", "again"]] as const) {
      r.s.onFinal(said, true);
      expect(r.board.ops.at(-1)).toBe(`control s2 ${c}`);
      expect(r.s.state.activity!.did).toEqual([{ k: "run", c }]);
    }
    expect(r.decide).toHaveBeenCalledTimes(calls);
    // Off screen: the one on screen is steered.
    r.board.list[1]!.inView = false;
    r.s.onFinal("Next step.", true);
    expect(r.board.ops.at(-1)).toBe("control s1 next");
    // Nothing to change (at the end): nothing said.
    r.board.stuck.add("next");
    const before = r.s.state.activity;
    r.s.onFinal("Next step.", true);
    expect(r.s.state.activity).toBe(before);
    // Every run off screen: the newest.
    r.board.list[0]!.inView = false;
    r.board.stuck.clear();
    r.s.onFinal("Next step.", true);
    expect(r.board.ops.at(-1)).toBe("control s2 next");
  });

  it("\"run it\" with newer code on screen that has not run goes to the model (to run that one)", async () => {
    const trace = vi.fn(async () => TRACE);
    const r = runRig([ok(draw(0.9, code("A"))), ok(runIt("s1")), ok(draw(0.9, code("B", ["y = 2", "y += 1"]))), ok(runIt("s2"))], trace);
    for (const line of ["Code A.", "Run it.", "Code B.", "Run it."]) { r.s.onFinal(line, true); await settle(); }
    expect(trace).toHaveBeenCalledTimes(2);
    expect(r.board.ops.filter((o) => o.startsWith("run "))).toEqual(["run s1 2", "run s2 2"]);
    // Now B is the newest run: "run it" replays it without the model.
    const calls = r.decide.mock.calls.length;
    r.s.onFinal("Run it.", true);
    expect(r.board.ops.at(-1)).toBe("control s2 again");
    expect(r.decide).toHaveBeenCalledTimes(calls);
    // B off screen: A is the code on screen, and it has run: "run it" replays A.
    r.board.list[1]!.inView = false;
    r.s.onFinal("Run it.", true);
    expect(r.board.ops.at(-1)).toBe("control s1 again");
    // Both off screen: the newest code, B, is the newest run.
    r.board.list[0]!.inView = false;
    r.s.onFinal("Run it.", true);
    expect(r.board.ops.at(-1)).toBe("control s2 again");
  });

  it("with no run on the board, those words are ordinary speech for the model", async () => {
    const r = runRig([]);
    r.s.onFinal("Next step.", true);
    await settle();
    expect(r.decide).toHaveBeenCalledTimes(1);
    expect(r.board.ops).toEqual([]);
  });
});
