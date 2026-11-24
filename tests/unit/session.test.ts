import { describe, expect, it, vi } from "vitest";
import { BoardSession, SESSION, type BoardPort, type Clock, type Removed, type SessionState } from "@/board/session";
import { itemKey, type BoardItem, type DecideContext, type DecideResult, type Decision, type Item, type Op, type Target } from "@/board/types";

const note = (text: string, style: "heading" | "text" = "text"): Item => ({ kind: "note", style, text });
const formula = (title: string): Item => ({ kind: "formula", tex: "F = m a", variables: [], title });
const draw = (confidence: number, ...items: Item[]): Decision => ({ action: "draw", confidence, items });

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
  list: (BoardItem & { item: Item })[] = [];
  failNext = false;
  focused: unknown[] = [];
  revealed: string[][] = [];
  throwOn: string | null = null;
  private n = 0;
  focus(at: unknown) { this.focused.push(at); }
  reveal(ids: string[]) { this.revealed.push(ids); }
  items() { return this.list.map(({ id, kind, title, item }) => ({ id, kind, title, key: itemKey(item) })); }
  slotFor() { return { x: 0, y: this.list.length * 100, w: 300, h: 80 }; }
  create(item: Item) {
    if (this.failNext) { this.failNext = false; return null; }
    if (this.throwOn && item.kind === "note" && item.text === this.throwOn) throw new Error("tldraw validation");
    const id = `s${++this.n}`;
    this.list.push({ id, kind: item.kind, title: item.kind === "note" ? item.text : item.title, item });
    return id;
  }
  ops: string[] = [];
  views = 0;
  missing = new Set<string>();
  private take(rows: (BoardItem & { item: Item })[]): Removed | null {
    if (!rows.length) return null;
    this.list = this.list.filter((x) => !rows.includes(x));
    return { ids: rows.map((x) => x.id), rows } as Removed;
  }
  remove(ids: string[]) { return this.take(this.list.filter((x) => ids.includes(x.id))); }
  clear() { return this.take([...this.list]); }
  restore(r: Removed) { this.list.push(...(r as unknown as { rows: (BoardItem & { item: Item })[] }).rows); }
  camera(op: "zoom_in" | "zoom_out" | "zoom_fit" | "back") {
    if (op === "back") { if (!this.views) return false; this.views--; }
    else this.views++;
    this.ops.push(op);
    return true;
  }
  private found(t: Target) { return this.list.some((x) => x.id === t.id) && !this.missing.has(t.id); }
  zoomTo(t: Target) { this.ops.push(`zoom_to ${t.id}${t.part ? "." + t.part : ""}`); return this.found(t); }
  highlight(t: Target) { this.ops.push(`highlight ${t.id}${t.part ? "." + t.part : ""}`); return this.found(t); }
  scale(t: Target, f: number) { this.ops.push(`scale ${t.id} ${f.toFixed(2)}`); return this.found(t); }
  titles() { return this.list.map((x) => x.title); }
}

function rig(answers: (DecideResult | ((ctx: DecideContext) => DecideResult | Promise<DecideResult>))[] = []) {
  const c = fakeClock();
  const board = new FakeBoard();
  const calls: DecideContext[] = [];
  const decide = vi.fn(async (ctx: DecideContext) => {
    calls.push(ctx);
    const a: DecideResult | ((ctx: DecideContext) => DecideResult | Promise<DecideResult>) = answers.shift() ?? { ok: true, decision: { action: "none", confidence: 0, items: [] }, ms: 0 };
    return typeof a === "function" ? a(ctx) : a;
  });
  const s = new BoardSession({ decide, board, clock: c.clock });
  const states: SessionState[] = [];
  s.subscribe((x) => states.push(x));
  return { s, board, calls, decide, states, ...c };
}
const ok = (decision: Decision): DecideResult => ({ ok: true, decision, ms: 10 });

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
    const r = rig([ok(draw(0.3, note("x"))), ok({ action: "none", confidence: 0, items: [] })]);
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
    release(ok({ action: "none", confidence: 0, items: [] }));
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

  it("half a sentence that drew nothing is sent again with the rest, so a split thought is seen whole", async () => {
    const r = rig([ok({ action: "none", confidence: 0, items: [] }), ok(draw(0.9, formula("Speed")))]);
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

  it("a low-confidence answer to half a sentence counts as nothing drawn; a preview counts as drawn", async () => {
    const r = rig([ok(draw(0.3, note("x"))), ok(draw(0.6, note("Maybe"))), ok({ action: "none", confidence: 0, items: [] })]);
    r.s.onFinal("one two three four five six seven eight nine ten", false);
    await settle();
    r.s.onFinal("eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty", false);
    await settle();
    expect(r.calls[1]!.fresh).toBe("one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty");
    expect(r.s.state.preview?.title).toBe("Maybe");
    r.s.onFinal("end.", true);
    await settle();
    expect(r.calls[2]!.fresh).toBe("end.");
  });

  it("speech that piles up during a call is decided straight after it, even mid-sentence", async () => {
    let release: (v: DecideResult) => void = () => undefined;
    const r = rig([() => new Promise<DecideResult>((res) => (release = res)), ok(draw(0.9, note("B")))]);
    r.s.onFinal("First.", true);
    await settle();
    r.s.onFinal("and then the water evaporates from the sea and rises", false); // 10 words, call still running
    expect(r.decide).toHaveBeenCalledTimes(1);
    release(ok({ action: "none", confidence: 0, items: [] }));
    await settle();
    expect(r.calls.map((c) => c.fresh)).toEqual(["First.", "and then the water evaporates from the sea and rises"]);
    // A short tail during a call waits for its sentence end as before.
    r.s.onFinal("as vapour", false);
    await settle();
    expect(r.decide).toHaveBeenCalledTimes(2);
  });

  it("a busy AI on half a sentence keeps the words once (carried, not also held)", async () => {
    const r = rig([{ ok: false, error: "busy" }, ok({ action: "none", confidence: 0, items: [] })]);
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
    release(ok({ action: "none", confidence: 0, items: [] }));
    await settle();
    expect(r.decide).toHaveBeenCalledTimes(1);
    r.s.onFinal("is mass times acceleration.", true);
    await settle();
    expect(r.calls[1]!.fresh).toBe("The net force is mass times acceleration.");
  });

  it("keeps only the last 30 s (and last 1500 chars) of context, and the last 8 board items", async () => {
    const r = rig();
    for (let i = 0; i < 10; i++) r.board.create(note(`item ${i}`));
    r.s.onFinal("old words.", true);
    await settle();
    await r.advance(SESSION.recentMs + 1);
    r.s.onFinal("x".repeat(SESSION.recentChars + 50) + ".", true);
    await settle();
    const last = r.calls.at(-1)!;
    expect(last.recent).not.toContain("old words");
    expect(last.recent.length).toBe(SESSION.recentChars);
    expect(last.board.map((b) => b.title)).toEqual(["item 2", "item 3", "item 4", "item 5", "item 6", "item 7", "item 8", "item 9"]);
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
    expect(again.board.list).toHaveLength(1); // only duplicates: nothing drawn, no preview
    expect(again.s.state.preview).toBeNull();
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
    expect(r.s.state.notice).toBe("draw_failed");
    expect(r.s.state.thinking).toBe(false);
    r.s.onFinal("two.", true);
    await settle();
    expect(r.board.titles()).toEqual(["fine", "next"]);
  });

  it("a preview that throws (slot lookup) shows draw_failed and the session carries on", async () => {
    const r = rig([ok(draw(0.7, note("A"))), ok(draw(0.95, note("B")))]);
    r.board.slotFor = () => { throw new Error("layout"); };
    r.s.onFinal("a.", true);
    await settle();
    expect(r.states.find((x) => x.thinking)?.thinkingAt).toBeNull();
    expect(r.s.state.notice).toBe("draw_failed");
    expect(r.s.state.preview).toBeNull();
    r.s.onFinal("b.", true);
    await settle();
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

  it("a failed create shows a notice", async () => {
    const r = rig([ok(draw(0.9, note("x")))]);
    r.board.failNext = true;
    r.s.onFinal("x.", true);
    await settle();
    expect(r.s.state.notice).toBe("draw_failed");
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
    const r = rig([{ ok: false, error: "failed" }, () => { throw new Error("network"); }, ok({ action: "none", confidence: 0, items: [] })]);
    r.s.onFinal("A.", true);
    await settle();
    expect(r.s.state.notice).toBe("ai_failed");
    await r.advance(SESSION.retryMs);
    expect(r.s.state.notice).toBe("ai_failed");
    expect(r.s.state.noticeId).toBe(2); // same notice twice still bumps
  });
});

describe("BoardSession: preview, undo, corrections", () => {
  it("mid confidence shows a preview at the slot; Tab draws it; it fades after previewMs", async () => {
    const r = rig([ok(draw(0.7, note("Inertia"))), ok(draw(0.7, note("Mass"), note("Weight")))]);
    r.s.onFinal("Inertia, maybe.", true);
    await settle();
    expect(r.s.state.preview).toMatchObject({ title: "Inertia", at: { x: 0, y: 0, w: 300, h: 80 }, expiresAt: 1000 + SESSION.previewMs });
    expect(r.board.focused).toEqual([{ x: 0, y: 0, w: 300, h: 80 }]); // brought into view
    expect(r.s.accept()).toBe(true);
    expect(r.board.titles()).toEqual(["Inertia"]);
    expect(r.s.accept()).toBe(false);
    r.s.onFinal("Mass and weight.", true);
    await settle();
    expect(r.s.state.preview?.title).toBe("Mass + Weight");
    await r.advance(SESSION.previewMs);
    expect(r.s.state.preview).toBeNull();
  });

  it("Esc dismisses; a commit clears an open preview; a new preview replaces the old one", async () => {
    const r = rig([ok(draw(0.7, note("A"))), ok(draw(0.7, note("B"))), ok(draw(0.7, note("B"))), ok(draw(0.9, note("C")))]);
    expect(r.s.dismiss()).toBe(false);
    r.s.onFinal("a.", true);
    await settle();
    r.s.onFinal("b.", true);
    await settle();
    expect(r.s.state.preview?.title).toBe("B");
    expect(r.s.dismiss()).toBe(true);
    expect(r.s.state.preview).toBeNull();
    r.s.onFinal("b again.", true); // same B preview comes back
    await settle();
    r.s.onFinal("c.", true);
    await settle();
    expect(r.s.state.preview).toBeNull();
    expect(r.board.titles()).toEqual(["C"]);
    expect(r.s.dismiss()).toBe(false);
  });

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

  it("voice undo needs commit confidence", async () => {
    const r = rig([ok(draw(0.9, note("A"))), ok({ action: "undo", confidence: 0.6, items: [] }), ok({ action: "undo", confidence: 0.9, items: [] })]);
    for (const t of ["a.", "hmm maybe take away what you just drew?", "yes, take away what you just drew."]) { r.s.onFinal(t, true); await settle(); }
    expect(r.board.list).toHaveLength(0);
    expect(r.decide).toHaveBeenCalledTimes(3);
  });

  it("replace_last swaps the last drawing (even with the same name), also from a preview", async () => {
    const r = rig([ok(draw(0.9, note("Speed"))), ok({ action: "replace_last", confidence: 0.9, items: [note("Speed")] }), ok({ action: "replace_last", confidence: 0.7, items: [note("Velocity")] })]);
    r.s.onFinal("speed.", true);
    await settle();
    r.s.onFinal("no, I meant speed.", true);
    await settle();
    expect(r.board.list.map((x) => x.id)).toEqual(["s2"]);
    r.s.onFinal("no, velocity.", true);
    await settle();
    r.s.accept();
    expect(r.board.titles()).toEqual(["Velocity"]);
    const empty = rig([ok({ action: "replace_last", confidence: 0.9, items: [note("X")] })]);
    empty.s.onFinal("no, X.", true);
    await settle();
    expect(empty.board.titles()).toEqual(["X"]); // nothing to replace: just draws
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

const cmd = (confidence: number, ...ops: Op[]): Decision => ({ action: "command", confidence, items: [], ops });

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

  it("model orders: highlight a part, zoom to a drawing, enlarge and shrink, remove (undoable)", async () => {
    const t: Target = { id: "s1", part: "root" };
    const r = rig([
      ok(draw(0.9, note("Tree"))),
      ok(cmd(0.9, { op: "highlight", target: t }, { op: "zoom_to", target: { id: "s1" } })),
      ok(cmd(0.9, { op: "enlarge", target: { id: "s1" } }, { op: "shrink", target: { id: "s1" } })),
      ok(cmd(0.9, { op: "remove", target: { id: "s1" } })),
    ]);
    for (const x of ["tree.", "point out the root.", "bigger then smaller.", "remove the tree."]) { r.s.onFinal(x, true); await settle(); }
    expect(r.board.ops).toEqual(["highlight s1.root", "zoom_to s1", "scale s1 1.50", "scale s1 0.67"]);
    expect(r.board.list).toHaveLength(0);
    expect(r.s.state.notice).toBe("removed");
    r.s.undo();
    expect(r.board.titles()).toEqual(["Tree"]);
  });

  it("orders that miss their target say so", async () => {
    const r = rig([
      ok(cmd(0.9, { op: "highlight", target: { id: "gone" } })),
      ok(cmd(0.9, { op: "enlarge", target: { id: "gone" } })),
      ok(cmd(0.9, { op: "remove", target: { id: "gone" } })),
    ]);
    for (const x of ["a.", "b.", "c."]) { r.s.onFinal(x, true); await settle(); expect(r.s.state.notice).toBe("not_found"); }
  });

  it("a guessed clear or remove (below commit confidence) does not run; harmless ops do", async () => {
    const r = rig([ok(draw(0.9, note("A"))), ok(cmd(0.7, { op: "clear" }, { op: "zoom_fit" }))]);
    r.s.onFinal("a.", true);
    await settle();
    r.s.onFinal("hmm, clear.", true);
    await settle();
    expect(r.board.list).toHaveLength(1);
    expect(r.board.ops).toEqual(["zoom_fit"]);
  });

  it("a draw can carry ops, and replace_last can name the drawing it replaces", async () => {
    const r = rig([
      ok(draw(0.9, note("A"), note("B"))),
      ok({ action: "replace_last", confidence: 0.9, items: [note("A as diagram")], replaces: { id: "s1" }, ops: [{ op: "zoom_fit" }] }),
    ]);
    r.s.onFinal("a b.", true);
    await settle();
    r.s.onFinal("show A as a diagram.", true);
    await settle();
    expect(r.board.titles()).toEqual(["B", "A as diagram"]);
    expect(r.board.ops).toEqual(["zoom_fit"]);
    r.s.undo(); // undoing the replacement puts A back and removes the new one
    expect(r.board.titles().sort()).toEqual(["A", "B"]);
  });

  it("undo skips steps whose drawings were all erased by hand; replace_last skips them too", async () => {
    const r = rig([ok(draw(0.9, note("A"))), ok(draw(0.9, note("B"))), ok({ action: "replace_last", confidence: 0.9, items: [note("C")] })]);
    for (const t of ["a.", "b."]) { r.s.onFinal(t, true); await settle(); }
    r.board.remove(["s2"]);
    r.s.onFinal("no, C.", true);
    await settle();
    expect(r.board.titles()).toEqual(["C"]); // replaced A, the newest still there
    r.board.remove(["s3"]);
    expect(r.s.undo()).toBe(true); // the C step: C is gone by hand, but A comes back
    expect(r.board.titles()).toEqual(["A"]);
    expect(r.s.undo()).toBe(true); // B's step is skipped (nothing left of it), A's own step removes A
    expect(r.board.titles()).toEqual([]);
  });

  it("replace_last without a target replaces the newest drawing still on the board", async () => {
    const r = rig([ok(draw(0.9, note("A"), note("B"))), ok({ action: "replace_last", confidence: 0.9, items: [note("C")] })]);
    r.s.onFinal("a b.", true);
    await settle();
    r.board.remove(["s2"]);
    r.s.onFinal("no, C.", true);
    await settle();
    expect(r.board.titles()).toEqual(["C"]);
  });

  it("a replacement preview keeps its target until accepted", async () => {
    const r = rig([ok(draw(0.9, note("A"), note("B"))), ok({ action: "replace_last", confidence: 0.7, items: [note("C")], replaces: { id: "s1" } })]);
    r.s.onFinal("a b.", true);
    await settle();
    r.s.onFinal("redo A.", true);
    await settle();
    expect(r.s.state.preview?.replaces).toEqual({ id: "s1" });
    r.s.accept();
    expect(r.board.titles()).toEqual(["B", "C"]);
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
    release(ok({ action: "none", confidence: 0, items: [] }));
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
