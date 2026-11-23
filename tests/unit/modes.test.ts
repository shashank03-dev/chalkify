import { describe, expect, it } from "vitest";
import { DEMO_SCRIPTS, getDemoScript } from "@/modes/demo/scripts";
import { playDemo, type Timers } from "@/modes/demo/player";
import { guardBroadcast, sandboxRoomId } from "@/modes/sandbox/sandbox";
import { routeSegment } from "@/ai/confusion/routing";
import { classifyRepetition } from "@/ai/confusion/repetition";
import { searchComponents, isLibraryMiss, getComponent } from "@/library/registry";
import { matchStep } from "@/canvas/animation/timeline";
import type { OrchestratorEvent, SyncMessage } from "@contracts/types";

describe("demo scripts", () => {
  it("ships Newton's second law and Binary search with ascending timestamps", () => {
    expect(DEMO_SCRIPTS.map((s) => s.title)).toEqual(["Newton's second law", "Binary search"]);
    for (const s of DEMO_SCRIPTS) {
      for (let i = 1; i < s.events.length; i++) expect(s.events[i].at_ms).toBeGreaterThan(s.events[i - 1].at_ms);
      for (const e of s.events) {
        expect(e.segment.t_end).toBeGreaterThan(e.segment.t_start);
        expect(e.exercises.length).toBeGreaterThan(0);
        expect(e.segment.lecture_id).toBe(s.topicMap.lecture_id);
      }
      expect(new Set(s.events.map((e) => e.segment.id)).size).toBe(s.events.length);
      for (const n of s.topicMap.nodes) if (n.candidate) expect(getComponent(n.candidate.component, n.candidate.version)).not.toBeNull();
    }
    expect(getDemoScript("binary-search")?.id).toBe("binary-search");
    expect(getDemoScript("nope")).toBeNull();
  });
  it("exercises the edge cases through real routing", () => {
    const routes = DEMO_SCRIPTS.flatMap((s) => s.events.map((e) => routeSegment(e.segment)));
    const kinds = new Set(routes.map((r) => (r.kind === "drop" ? `drop:${r.reason}` : r.kind === "preview_only" ? `preview:${r.reason}` : r.kind)));
    for (const k of ["teacher", "student_question", "drop:short", "drop:language", "drop:low_asr", "drop:not_final", "preview:overlap"]) expect(kinds.has(k), k).toBe(true);
  });
  it("Newton: say-terms drive steps, the formula is present, repetition kinds are both covered", () => {
    const s = getDemoScript("newtons-second-law")!;
    const def = getComponent("cmp_free_body_block", "1.0.0")!;
    const texts = s.events.map((e) => e.segment.text);
    expect(texts.some((t) => matchStep(def, 0, t) === 1)).toBe(true);
    expect(texts.some((t) => matchStep(def, 1, t) === 2)).toBe(true);
    expect(searchComponents(texts[2], "physics", 9)[0].definition.id).toBe("cmp_free_body_block");
    const shown = { terms: ["force", "mass", "acceleration"], claims: ["force equals mass times acceleration"], angles: [] };
    expect(classifyRepetition({ terms: ["force"], claims: ["double the force, double the acceleration"], angle: null }, shown)).toBe("addition");
    expect(classifyRepetition({ terms: ["force", "mass"], claims: ["Force is mass times acceleration"], angle: null }, shown)).toBe("identical");
  });
  it("Binary search: component match and a library miss line", () => {
    const s = getDemoScript("binary-search")!;
    expect(searchComponents(s.events[1].segment.text, "computer_science", 10)[0].definition.id).toMatch(/binary_search|array_list/);
    expect(isLibraryMiss(searchComponents("the hackathon results come out on friday", "computer_science", 10))).toBe(true);
  });
});

function fakeTimers(): Timers & { run: () => void; pending: number } {
  const q: { cb: () => void; ms: number; id: number }[] = [];
  let id = 0;
  return {
    set: (cb, ms) => { q.push({ cb, ms, id: ++id }); return id; },
    clear: (h) => { const i = q.findIndex((x) => x.id === h); if (i >= 0) q.splice(i, 1); },
    run: () => { q.sort((a, b) => a.ms - b.ms).splice(0).forEach((x) => x.cb()); },
    get pending() { return q.length; },
  };
}

describe("demo player", () => {
  it("emits every event as a transcript, in order, at segment end time / speed", async () => {
    const t = fakeTimers();
    const out: OrchestratorEvent[] = [];
    const s = getDemoScript("binary-search")!;
    const p = playDemo(s, (e) => out.push(e), { timers: t, speed: 2 });
    expect(t.pending).toBe(s.events.length);
    t.run();
    await p.done;
    expect(out.map((e) => (e.type === "transcript" ? e.segment.id : ""))).toEqual(s.events.map((e) => e.segment.id));
  });
  it("stop cancels pending events; empty scripts finish at once", async () => {
    const t = fakeTimers();
    const out: OrchestratorEvent[] = [];
    const p = playDemo(getDemoScript("newtons-second-law")!, (e) => out.push(e), { timers: t, speed: -1 });
    p.stop();
    t.run();
    await p.done;
    expect(out).toEqual([]);
    await playDemo({ ...getDemoScript("binary-search")!, events: [] }, () => {}, { timers: t }).done;
  });
});

describe("sandbox", () => {
  const msg: SyncMessage = { type: "viewport", viewport: { x: 0, y: 0, zoom: 1, target_shape_id: null }, ts: 1 };
  it("never broadcasts outside a live lecture", () => {
    const sent: SyncMessage[] = [];
    for (const mode of ["sandbox", "rehearsal", "demo", "preflight"] as const) expect(guardBroadcast(mode, (m) => sent.push(m))(msg)).toBe(false);
    expect(sent).toEqual([]);
    expect(guardBroadcast("live", (m) => sent.push(m))(msg)).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sandboxRoomId("t1")).toBe("sandbox:t1");
  });
});
