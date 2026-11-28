import { describe, expect, it } from "vitest";
import { CLOSING, closingSaid, pickRecap, recapPart, recapPicPart, recapSvg, topicSaid, type ClosingCues } from "@/demo/closing";
import { closingLook, morphSvg, OPENING } from "@/demo/opening";
import { MORPH } from "@/canvas/animation/morph";
import { MOTION } from "@/canvas/animation/motion";

const C: ClosingCues = { product: "Chalkify", brand: "#3B3FD8", cta: "Try Chalkify today", cues: ["thank you"], topics: [
  { title: "What it is", cues: ["this is chalkify"], part: "opening" },
  { title: "How it listens", cues: ["it listens"], part: "talk" },
  { title: "How it decides", cues: ["it decides", "the model"], part: "talk" },
  { title: "Wrap up", cues: ["thank you"], part: "closing" },
] };

describe("closing: when it starts, and which topic a line is in", () => {
  it("the call to action (all its words) or a closing cue starts it", () => {
    expect(closingSaid(C, "So go and try Chalkify today!")).toBe(true);
    expect(closingSaid(C, "Thank you all.")).toBe(true);
    expect(closingSaid(C, "Try it today.")).toBe(false);
    expect(closingSaid(C, "Thanks for listening.")).toBe(false);
  });
  it("a line moves to the last talk topic whose cue it says; opening and closing cues are not topics of the talk", () => {
    expect(topicSaid(C, "First, it listens.")).toBe(1);
    expect(topicSaid(C, "It listens, then the model decides.")).toBe(2);
    expect(topicSaid(C, "This is Chalkify. Thank you.")).toBeNull();
  });
});

describe("closing: the recap", () => {
  it("one per talk topic, in talk order: a diagram over a picture over a component, the newest of its kind; never words", () => {
    const drawn = [
      { id: "a", kind: "doodle", topic: 1 }, { id: "b", kind: "diagram", topic: 1 }, { id: "c", kind: "diagram", topic: 1 }, { id: "n", kind: "note", topic: 2 },
      { id: "o", kind: "opening", topic: null }, { id: "d", kind: "component", topic: 2 }, { id: "t", kind: "team", topic: 0 },
    ];
    expect(pickRecap(C, drawn)).toEqual([{ id: "t", title: "What it is" }, { id: "c", title: "How it listens" }, { id: "d", title: "How it decides" }]);
    expect(pickRecap(C, [{ id: "n", kind: "note", topic: 1 }])).toEqual([]);
  });
  it("no drawing has a topic: the newest pictures themselves, uncaptioned; at most CLOSING.max either way", () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ id: `d${i}`, kind: "diagram", topic: null }));
    expect(pickRecap(C, many)).toEqual(many.slice(-CLOSING.max).map((d) => ({ id: d.id, title: "" })));
    const topics = { ...C, topics: Array.from({ length: 9 }, (_, i) => ({ title: `T${i}`, cues: [], part: "talk" as const })) };
    expect(pickRecap(topics, many.map((d, i) => ({ ...d, topic: i })))).toHaveLength(CLOSING.max);
  });
  it("the row: a caption under each place; a picture fades into it once exported; deterministic, safe", () => {
    const empty = recapSvg(["How it listens", ""], []);
    expect(empty.parts.map((p) => p.id)).toEqual([recapPart(0), recapPart(1)]);
    expect(empty.w).toBe(16 * 2 + 2 * CLOSING.thumbW + CLOSING.gap);
    expect(empty.svg).toContain('data-label="How it listens"');
    expect(empty.svg).not.toContain("<image");
    const full = recapSvg(["How it listens", "How it decides"], [{ svg: '<svg onload="x"><path d="M0 0"/></svg>' }, null]);
    expect(full.svg).toMatch(new RegExp(`data-part="${recapPicPart(0)}"><image data-fade="" [^>]*preserveAspectRatio="xMidYMid meet" href="data:image/svg\\+xml,%3Csvg%20onload`));
    expect(full.svg).not.toContain(recapPicPart(1)); // that drawing couldn't be exported: just its caption
    expect([full.w, full.h]).toEqual([empty.w, empty.h]); // the pictures never resize it
    expect(recapSvg([], []).w).toBe(32);
  });
});

describe("closing: the bookend", () => {
  it("the call to action in the brand without an underline, then the name with underline and logo, morphed as the opening", () => {
    const c = { ...C, logo: "<svg/>" };
    expect(closingLook(c, "cta")).toEqual({ stage: "cta", text: "Try Chalkify today", fontPx: OPENING.fontPx.cta, ink: "#3B3FD8", underline: false });
    expect(closingLook(c, "end")).toEqual({ stage: "end", text: "Chalkify", fontPx: OPENING.fontPx.end, ink: "#3B3FD8", underline: true, logo: "<svg/>" });
    expect(closingLook(C, "end")).not.toHaveProperty("logo");
    const m = morphSvg(closingLook(c, "cta"), closingLook(c, "end"), "s");
    expect(m.ms).toBe(MORPH.frames * MOTION.frameMs); // no scratch: the call to action is not a problem
    // dx moves the step before (the first frame of a problem is it, scratched); the finished step doesn't move.
    const problem = { stage: "problem" as const, text: "slide decks", fontPx: 72, ink: "#6B6C75", underline: false };
    const first = (svg: string) => Number(/d="M([\d.-]+)/.exec(svg.slice(svg.indexOf("chalk-mf")))![1]);
    const still = morphSvg(problem, closingLook(c, "end"), "s"), moved = morphSvg(problem, closingLook(c, "end"), "s", -100);
    expect(first(moved.svg)).toBeCloseTo(first(still.svg) - 100, 0);
    expect(moved.svg.slice(moved.svg.indexOf("chalk-mend"))).toBe(still.svg.slice(still.svg.indexOf("chalk-mend")));
  });
});
