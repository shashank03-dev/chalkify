import { describe, expect, it } from "vitest";
import { GATE } from "@/config/gate";
import { makeSession, say } from "../helpers/fixtures";

const FBD = "let's draw the free body diagram with gravity and normal force on the block";
const FBD_PARTIAL_LOW = "so the normal force"; // topic match, no explanatory verb

const shapes = (c: ReturnType<typeof makeSession>["canvas"]) => [...c.shapes.values()];

describe("commit and ghost flow (spec 4.2, edge case 4)", () => {
  it("high confidence: ghost on the partial, commit on the final", async () => {
    const h = makeSession();
    await h.session.start();
    await say(h.session, h.clock, FBD, { final: false });
    expect(h.session.currentGhost()).not.toBeNull();
    expect(h.canvas.shapes.size).toBe(0); // partial never commits
    await say(h.session, h.clock, FBD, { partialFirst: false });
    expect(h.canvas.shapes.size).toBe(1);
    const s = shapes(h.canvas)[0]!;
    expect(s.origin).toBe("ai");
    expect(s.nodeId).toBe("n_fbd");
    expect(h.session.currentGhost()).toBeNull();
    expect(h.events.some((e) => e.type === "commit")).toBe(true);
  });

  it("commits reuse the cached component from the briefing (no planner model call)", async () => {
    const h = makeSession();
    await say(h.session, h.clock, FBD);
    const s = shapes(h.canvas)[0]!;
    expect(s.action.type === "create" && s.action.ref?.component).toBe("cmp_free_body_block");
    expect(h.metrics.snapshot().cachedComponentMs.length).toBe(1);
    expect(h.metrics.snapshot().cachedComponentMs[0]!).toBeLessThan(50);
    expect(h.metrics.snapshot().firstStrokeMs.length).toBe(1);
  });

  it("ghosts fade after 4 s and are not counted as dismissals", async () => {
    const h = makeSession({ presenterId: "t1" });
    h.verifier.setDown(true); // ghost-only
    await say(h.session, h.clock, FBD);
    expect(h.session.currentGhost()).not.toBeNull();
    h.clock.advance(GATE.ghostFadeMs + 1);
    expect(h.session.currentGhost()).toBeNull();
    expect(h.ghosts.list()).toHaveLength(0);
    expect(h.session.mutedNodes.size).toBe(0);
  });

  it("Tab accepts a ghost; Esc dismisses it and logs the signal", async () => {
    const h = makeSession();
    h.verifier.setDown(true);
    await say(h.session, h.clock, FBD);
    expect(h.session.accept()).toBe(true);
    expect(h.canvas.shapes.size).toBe(1);
    expect(h.session.accept()).toBe(false);

    h.clock.advance(GATE.cooldownMs);
    await say(h.session, h.clock, "let's write newton's second law, net force equals mass times acceleration");
    expect(h.session.currentGhost()).not.toBeNull();
    expect(h.session.dismiss()).toBe(true);
    expect(h.session.dismiss()).toBe(false);
    await h.outbox.flush();
    expect(h.sink.rows.some((r) => r.table === "ai_actions" && r.row.dismissed === true)).toBe(true);
  });

  it("ghosts never reach the synced board (local-only layer)", async () => {
    const h = makeSession();
    h.verifier.setDown(true);
    await say(h.session, h.clock, FBD);
    expect(h.ghosts.list()).toHaveLength(1);
    expect(h.canvas.shapes.size).toBe(0);
    expect(() => h.canvas.createShape({ type: "create", shape_id: "x", ref: null, segment_id: "s" }, { ghost: true, aiActionId: null, at: { x: 0, y: 0, w: 1, h: 1 }, nodeId: null, label: "" })).toThrow();
  });

  it("tray pick 1-9 commits the chosen alternative", async () => {
    const h = makeSession();
    h.verifier.setDown(true);
    await say(h.session, h.clock, "let's draw the free body diagram, then net force and acceleration");
    const g = h.session.currentGhost()!;
    expect(g.candidates.length).toBeGreaterThan(1);
    const second = g.candidates[1]!.node_id;
    expect(h.session.pickAlternative(9)).toBe(false);
    expect(h.session.pickAlternative(2)).toBe(true);
    expect(shapes(h.canvas)[0]!.nodeId).toBe(second);
  });
});

describe("edge case 1: false triggers", () => {
  it("jokes, anecdotes and admin talk draw nothing", async () => {
    const h = makeSession();
    await say(h.session, h.clock, "remember to submit your homework on friction by friday");
    await say(h.session, h.clock, "funny story, when i was a kid i slipped on a slope");
    expect(h.canvas.shapes.size).toBe(0);
    expect(h.session.currentGhost()).toBeNull();
  });
  it("a topic mention without an explanatory verb stays quiet", async () => {
    const h = makeSession();
    await say(h.session, h.clock, FBD_PARTIAL_LOW + " is interesting");
    expect(h.canvas.shapes.size).toBe(0);
  });
});

describe("edge case 2: ambiguous phrases", () => {
  it("passes the last 3 AI elements and the cursor to the gate", async () => {
    const h = makeSession({ cursor: () => ({ x: 120, y: 80 }) });
    await say(h.session, h.clock, FBD);
    h.clock.advance(GATE.cooldownMs);
    await say(h.session, h.clock, "this one goes here, the arrow points up");
    const last = h.llm.calls.at(-1)!;
    expect(last.input.context.cursor).toEqual({ x: 120, y: 80 });
    expect(last.input.context.lastAiElements.length).toBe(1);
    expect(last.input.context.lastAiElements[0]!.node_id).toBe("n_fbd");
  });
});

describe("edge case 3: repetition becomes an update", () => {
  it("a second mention with new terms updates the same shape", async () => {
    const h = makeSession();
    await say(h.session, h.clock, FBD);
    h.clock.advance(GATE.cooldownMs);
    await say(h.session, h.clock, "now let's add friction to the free body diagram");
    expect(h.canvas.shapes.size).toBe(1);
    const s = shapes(h.canvas)[0]!;
    expect(s.props.add_terms).toEqual(expect.arrayContaining(["friction"]));
  });
  it("an identical mention does nothing and is logged as identical", async () => {
    const h = makeSession();
    await say(h.session, h.clock, FBD);
    h.clock.advance(GATE.cooldownMs);
    await say(h.session, h.clock, FBD);
    const before = JSON.stringify(shapes(h.canvas)[0]!.props);
    h.clock.advance(GATE.cooldownMs);
    await say(h.session, h.clock, FBD);
    expect(h.canvas.shapes.size).toBe(1);
    expect(JSON.stringify(shapes(h.canvas)[0]!.props)).toBe(before);
    await h.outbox.flush();
    expect(h.sink.rows.some((r) => (r.row.meta as { repeat_kind?: string })?.repeat_kind === "identical")).toBe(true);
  });
  it("after a teacher edits it, no new diagram for that node within 20 s", async () => {
    const h = makeSession();
    await say(h.session, h.clock, FBD);
    const id = shapes(h.canvas)[0]!.id;
    h.canvas.humanEdit(id, { color: "red" });
    h.clock.advance(GATE.cooldownMs);
    await say(h.session, h.clock, "let's draw the free body diagram again with friction");
    expect(h.canvas.shapes.size).toBe(1);
    h.clock.advance(GATE.perNodeRepeatMs);
    await say(h.session, h.clock, "let's draw the free body diagram again with friction");
    expect(h.canvas.shapes.size).toBe(2);
  });
});

describe("edge case 5: code-mixed speech", () => {
  it("never triggers a drawing, but D still works", async () => {
    const h = makeSession();
    await say(h.session, h.clock, FBD, { language: "hi" });
    await say(h.session, h.clock, FBD, { confidence: 0.3 });
    expect(h.canvas.shapes.size).toBe(0);
    const r = await h.session.drawWhatISaid("free body diagram with normal force");
    expect(r.status).toBe("committed");
  });
});

describe("edge case 6: mid-sentence correction", () => {
  it("'no wait, I mean ...' updates the most recent AI shape, never draws", async () => {
    const h = makeSession();
    await say(h.session, h.clock, FBD);
    h.clock.advance(GATE.cooldownMs);
    await say(h.session, h.clock, "no wait, I mean friction acts on the block, draw newton's second law");
    expect(h.canvas.shapes.size).toBe(1);
    expect(shapes(h.canvas)[0]!.props.claims).toBeDefined();
  });
  it("'scratch that' undoes the last AI shape", async () => {
    const h = makeSession();
    await say(h.session, h.clock, FBD);
    h.clock.advance(GATE.cooldownMs);
    await say(h.session, h.clock, "actually scratch that one please");
    expect(h.canvas.shapes.size).toBe(0);
  });
  it("a correction with no AI shape on the board does nothing", async () => {
    const h = makeSession();
    await say(h.session, h.clock, "no wait, I mean the free body diagram with gravity, let's draw it");
    expect(h.canvas.shapes.size).toBe(0);
  });
  it("every AI shape keeps its segment_id", async () => {
    const h = makeSession();
    await say(h.session, h.clock, FBD);
    const s = shapes(h.canvas)[0]!;
    expect(s.action.segment_id).toMatch(/[0-9a-f-]{36}/);
    expect(h.session.aiElements()[0]!.segment_id).toBe(s.action.segment_id);
  });
});

describe("edge case 7: student questions", () => {
  it("the voice check rejects them; D draws the answer from the heard transcript", async () => {
    const h = makeSession();
    await say(h.session, h.clock, "what is a free body diagram, can you draw the normal force", { voice: 0.2, speaker: null });
    expect(h.canvas.shapes.size).toBe(0);
    expect(h.events.some((e) => e.type === "voice_badge" && !e.recognised)).toBe(true);
    expect((await h.session.drawWhatISaid()).status).toBe("committed");
    expect(h.canvas.shapes.size).toBe(1);
  });
});

describe("edge case 8: network drop", () => {
  it("pauses the AI with a badge, buffers audio, board stays editable", async () => {
    const frames: number[] = [];
    const h = makeSession({ audioBuffer: { append: (_f, ts) => frames.push(ts) } });
    await h.session.start();
    h.session.setOnline(false);
    expect(h.events.some((e) => e.type === "service_status" && e.service === "sync" && e.status === "down")).toBe(true);
    h.session.onAudio(new ArrayBuffer(320), true);
    expect(frames).toHaveLength(1);
    await say(h.session, h.clock, FBD);
    expect(h.canvas.shapes.size).toBe(0);
    h.canvas.createShape({ type: "create", shape_id: "teacher1", ref: null, segment_id: "x" }, { ghost: false, aiActionId: null, at: { x: 0, y: 0, w: 10, h: 10 }, nodeId: null, label: "pen" });
    expect(h.canvas.exists("teacher1")).toBe(true);
    h.session.setOnline(true);
    await say(h.session, h.clock, FBD);
    expect(h.canvas.shapes.size).toBe(2);
  });
});

describe("edge case 9: Z undo + 3-dismiss muting", () => {
  it("Z undoes the last AI action", async () => {
    const h = makeSession();
    await say(h.session, h.clock, FBD);
    expect(h.session.undo()).toBe(true);
    expect(h.canvas.shapes.size).toBe(0);
    expect(h.session.undo()).toBe(false);
    expect(h.events.some((e) => e.type === "undo")).toBe(true);
  });
  it("Z on an update restores the previous props, not the whole shape", async () => {
    const h = makeSession();
    await say(h.session, h.clock, FBD);
    h.clock.advance(GATE.cooldownMs);
    await say(h.session, h.clock, "now let's add friction to the free body diagram");
    h.session.undo();
    expect(h.canvas.shapes.size).toBe(1);
    expect(shapes(h.canvas)[0]!.props.add_terms).toBeUndefined();
  });
  it("Z never deletes a shape the teacher has edited", async () => {
    const h = makeSession();
    await say(h.session, h.clock, FBD);
    h.canvas.humanEdit(shapes(h.canvas)[0]!.id, { color: "red" });
    h.session.undo();
    expect(h.canvas.shapes.size).toBe(1);
  });
  it("three dismissals of the same node mute it for the lecture", async () => {
    const h = makeSession();
    h.verifier.setDown(true);
    for (let i = 0; i < 3; i++) {
      await say(h.session, h.clock, FBD);
      expect(h.session.currentGhost()).not.toBeNull();
      h.session.dismiss();
      h.clock.advance(GATE.cooldownMs);
    }
    expect(h.session.mutedNodes.has("n_fbd")).toBe(true);
    await say(h.session, h.clock, FBD);
    expect(h.session.currentGhost()?.action).not.toMatchObject({ ref: { component: "cmp_free_body_block" } });
  });
});

describe("edge case 10: idle ASR", () => {
  it("closes after 30 s of silence and reopens on speech", async () => {
    const h = makeSession();
    await h.session.start();
    expect(h.asr.isOpen).toBe(true);
    h.clock.advance(GATE.idleAsrCloseMs + 5000);
    expect(h.asr.isOpen).toBe(false);
    h.session.onAudio(new ArrayBuffer(320), false);
    expect(h.asr.isOpen).toBe(false); // silence does not reopen
    h.session.onAudio(new ArrayBuffer(320), true);
    await Promise.resolve();
    expect(h.asr.isOpen).toBe(true);
    expect(h.asr.opens).toBe(2);
  });
  it("mute closes the socket; unmute reopens it", async () => {
    const h = makeSession();
    await h.session.start();
    expect(h.session.toggleMute()).toBe(true);
    expect(h.asr.isOpen).toBe(false);
    h.session.onAudio(new ArrayBuffer(320), true);
    expect(h.asr.isOpen).toBe(false);
    expect(h.session.toggleMute()).toBe(false);
    await Promise.resolve();
    expect(h.asr.isOpen).toBe(true);
  });
  it("opens with briefing keyterms and a rate-adapted endpointing value", async () => {
    const h = makeSession();
    await h.session.start();
    expect(h.asr.opts!.keyterms).toContain("normal force");
    expect(h.asr.opts!.endpointingMs).toBeGreaterThanOrEqual(200);
  });
});

describe("edge case 11: off-script teaching", () => {
  it("stays quiet, logs drift, and D offers 'draw anyway?' as a ghost", async () => {
    const h = makeSession();
    await say(h.session, h.clock, "let's draw the water cycle with evaporation and clouds");
    expect(h.canvas.shapes.size).toBe(0);
    expect(h.session.offScript).toContain("water cycle");
    expect(h.session.drift.length).toBe(1);
    expect((await h.session.drawWhatISaid()).status).toBe("offscript");
    const r = await h.session.drawWhatISaid(undefined, true);
    expect(r.status).toBe("ghost");
    expect(h.session.currentGhost()!.kind).toBe("library_miss");
    await h.outbox.flush();
    expect(h.sink.rows.some((x) => (x.row.meta as { drift?: boolean } | undefined)?.drift)).toBe(true);
  });
  it("D with nothing heard is a no-op", async () => {
    const h = makeSession();
    expect((await h.session.drawWhatISaid()).status).toBe("empty");
  });
});

describe("edge case 12: overlapping speech", () => {
  it("previews only, never commits", async () => {
    const h = makeSession();
    await say(h.session, h.clock, FBD, { overlap: true });
    expect(h.canvas.shapes.size).toBe(0);
    expect(h.session.currentGhost()).not.toBeNull();
  });
});

describe("edge case 14: speakers, mic grabbed", () => {
  it("slow speakers get a longer window and more end-of-sentence silence; fast speakers less", () => {
    const slow = makeSession().session.rate;
    for (let i = 0; i < 5; i++) slow.add("one two three four five", 5000); // 1 wps
    const fast = makeSession().session.rate;
    for (let i = 0; i < 5; i++) fast.add("one two three four five six seven eight nine ten eleven twelve", 2500); // ~4.8 wps
    expect(slow.contextWindowMs()).toBeGreaterThan(GATE.contextWindowMs);
    expect(fast.contextWindowMs()).toBeLessThan(GATE.contextWindowMs);
    expect(slow.endpointingMs()).toBeGreaterThan(fast.endpointingMs());
    expect(slow.contextWindowMs()).toBeLessThanOrEqual(30_000);
    expect(fast.contextWindowMs()).toBeGreaterThanOrEqual(12_000);
    slow.add("x", 100); // too short to count
  });
  it("mic grabbed by someone else: per-segment check rejects and the badge flips back", async () => {
    const h = makeSession();
    await say(h.session, h.clock, FBD, { voice: 0.3 });
    expect(h.canvas.shapes.size).toBe(0);
    await say(h.session, h.clock, FBD, { voice: 0.95 });
    const badges = h.events.filter((e) => e.type === "voice_badge").map((e) => (e as { recognised: boolean }).recognised);
    expect(badges).toEqual([false, true]);
    expect(h.canvas.shapes.size).toBe(1);
  });
  it("co-teaching: only the presenter's voice drives the AI", async () => {
    const h = makeSession();
    await say(h.session, h.clock, FBD, { speaker: "t2" });
    expect(h.canvas.shapes.size).toBe(0);
    h.session.setPresenter("t2");
    await say(h.session, h.clock, FBD, { speaker: "t2" });
    expect(h.canvas.shapes.size).toBe(1);
  });
});

describe("pipeline robustness", () => {
  it("a throwing bus listener never stops the pipeline", async () => {
    const h = makeSession();
    h.bus.on(() => {
      throw new Error("ui bug");
    });
    await say(h.session, h.clock, FBD);
    expect(h.canvas.shapes.size).toBe(1);
  });
  it("stale partials are skipped when a newer segment is queued", async () => {
    const h = makeSession();
    const base = { start: 0, end: 2000, confidence: 0.95, language: "en", demo: { speakerId: "t1", voice: 0.95 } };
    void h.session.onAsrSegment({ ...base, text: "let's", isFinal: false });
    void h.session.onAsrSegment({ ...base, text: "let's draw", isFinal: false });
    await h.session.onAsrSegment({ ...base, text: FBD, isFinal: true });
    await h.session.idle();
    expect(h.canvas.shapes.size).toBe(1);
    h.session.stop();
  });
});
