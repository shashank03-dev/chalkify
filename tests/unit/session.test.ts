import { describe, expect, it, vi } from "vitest";
import { BoardSession, SESSION, type BoardPort, type Clock, type SessionState } from "@/board/session";
import { itemKey, type BoardItem, type DecideContext, type DecideResult, type Decision, type Item } from "@/board/types";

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
  remove(id: string) {
    const i = this.list.findIndex((x) => x.id === id);
    if (i < 0) return false;
    this.list.splice(i, 1);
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
    expect(r.states.some((x) => x.thinking)).toBe(true);
    expect(r.s.state.thinking).toBe(false);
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
    r.board.remove("s2"); // teacher erased B by hand
    expect(r.s.undo()).toBe(true);
    expect(r.board.list).toHaveLength(0);
    expect(r.s.state.notice).toBe("undone");
    expect(r.s.undo()).toBe(false);
    expect(r.s.state.notice).toBe("nothing_to_undo");
  });

  it("voice undo needs commit confidence", async () => {
    const r = rig([ok(draw(0.9, note("A"))), ok({ action: "undo", confidence: 0.6, items: [] }), ok({ action: "undo", confidence: 0.9, items: [] })]);
    for (const t of ["a.", "scratch that?", "scratch that."]) { r.s.onFinal(t, true); await settle(); }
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
