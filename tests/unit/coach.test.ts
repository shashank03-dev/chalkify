import { describe, expect, it } from "vitest";
import { afterEvent, cardSpot, COACH_KEY, COACH_STEPS, coachDone, eventsOf, markCoachDone } from "@/board/coach";
import { CHARACTER_IDS } from "@/site/cast";

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };

describe("first-board tour", () => {
  it("is the site's five helpers in the story's order, the last ending only on Done", () => {
    expect(COACH_STEPS.map((s) => s.id)).toEqual(CHARACTER_IDS);
    expect(COACH_STEPS.at(-1)!.waitFor).toBeNull();
  });

  it("moves on by itself only for what the step waits for", () => {
    expect(afterEvent(0, "mic")).toBe(1);
    expect(afterEvent(0, "drew")).toBe(0);
    expect(afterEvent(1, "drew")).toBe(2);
    expect(afterEvent(2, "pointed")).toBe(3);
    expect(afterEvent(3, "undid")).toBe(4);
    expect(afterEvent(4, "undid")).toBe(4);
    expect(afterEvent(9, "mic")).toBe(9);
  });

  it("reads what the board did: a drawing or an addition, a ring (not other motion), an undo", () => {
    expect(eventsOf(null)).toEqual([]);
    expect(eventsOf({ id: 1, said: "x", did: [{ k: "drew", what: "Sun" }, { k: "added", what: "Sea" }] })).toEqual(["drew"]);
    expect(eventsOf({ id: 2, said: "x", did: [{ k: "animated", what: "Sun", motion: "point" }, { k: "animated", what: "Sun", motion: "spin" }] })).toEqual(["pointed"]);
    expect(eventsOf({ id: 3, said: "x", did: [{ k: "undid" }, { k: "unsure" }] })).toEqual(["undid"]);
  });

  it("is remembered once done; storage that throws counts as done so it never nags", () => {
    const s = mem();
    expect(coachDone(s)).toBe(false);
    markCoachDone(s);
    expect([coachDone(s), s.getItem(COACH_KEY)]).toEqual([true, "done"]);
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("full"); } };
    expect(coachDone(broken)).toBe(true);
    expect(() => markCoachDone(broken)).not.toThrow();
  });

  it("puts the card above a low target and below a high one, centred, on screen, pointing at it", () => {
    const screen = { w: 1000, h: 800 }, card = { w: 300, h: 140 };
    expect(cardSpot({ x: 480, y: 740, w: 40, h: 40 }, card, screen)).toEqual({ x: 350, y: 584, above: true, pointX: 150 });
    expect(cardSpot({ x: 10, y: 10, w: 30, h: 30 }, card, screen)).toEqual({ x: 12, y: 56, above: false, pointX: 24 });
    expect(cardSpot({ x: 960, y: 10, w: 30, h: 30 }, card, screen).x).toBe(688);
    // A screen smaller than the card: pinned to the margins.
    expect(cardSpot({ x: 0, y: 0, w: 10, h: 10 }, { w: 400, h: 900 }, { w: 300, h: 600 })).toMatchObject({ x: 12, y: 12 });
    expect(cardSpot({ x: 0, y: 590, w: 10, h: 10 }, { w: 400, h: 900 }, { w: 300, h: 600 })).toMatchObject({ y: 12, above: true });
  });
});
