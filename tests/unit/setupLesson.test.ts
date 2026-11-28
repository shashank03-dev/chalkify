// Lesson setup (session-setup skill): roadmap edits (reword or remove) and the Mic check's reading of a line.
import { describe, expect, it } from "vitest";
import { micCheck, newSession, removeItem, reword } from "@/setup/lesson";
import { fromOutline } from "@/board/roadmap";

describe("lesson setup", () => {
  it("items can be reworded (cut to 5 words; empty keeps the old words) or removed", () => {
    const r = fromOutline("x", "Rain\nSnow");
    expect(reword(r, "r1", "Rain falls from the clouds onto us").items[0]!.title).toBe("Rain falls from the clouds");
    expect(reword(r, "r1", "  ")).toBe(r);
    expect(removeItem(r, "r1").items.map((i) => i.id)).toEqual(["r2"]);
  });
  it("the Mic check: the items a line would cover and the names it heard", () => {
    const r = fromOutline("x", "Evaporation\nCondensation");
    expect(micCheck("First, evaporation from the sea, says Deepgram.", r, ["Deepgram", "Gemini"])).toEqual({ covers: ["Evaporation"], names: ["Deepgram", "Evaporation"] });
    expect(micCheck("Hello everyone.", r)).toEqual({ covers: [], names: [] });
  });
  it("a new talk's id", () => {
    expect(newSession(() => "abcdef0123456789")).toBe("talk-abcdef012345");
    expect(newSession().startsWith("talk-")).toBe(true);
  });
});
