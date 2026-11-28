// Corrections (spec section 3, board-corrections skill): the parser, the look, the take-back grammar.
import { describe, expect, it } from "vitest";
import { correctionSvg, CORRECTION } from "@/library/correction";
import { parsePlan, type ToolCall } from "@/board/plan";
import { matchCommand } from "@/board/commands";
import { buildShape } from "@/board/tldrawPort";
import { agentTools } from "@/board/tools";
import { itemKey, itemTitle, ITEM_KINDS } from "@/board/types";
import { formOf } from "@/board/plan";

const call = (name: string, args: unknown): ToolCall => ({ name, args });
const BOARD = [{ id: "shape:a", kind: "formula" as const, title: "Speed" }];

describe("correctionSvg", () => {
  it("one red line: the wrong words, a strike through them, an arrow, the right words; no boil; deterministic", () => {
    const c = correctionSvg("F = m over a", "F = m a");
    expect(c.svg).toContain(CORRECTION.color);
    expect(c.svg).not.toContain("currentColor");
    expect(c.svg).not.toContain("data-boil");
    expect(c.svg).toContain('data-label="F = m over a"');
    expect(c.svg).toContain('data-label="F = m a"');
    expect(c.svg.indexOf('data-label="F = m over a"')).toBeLessThan(c.svg.indexOf('data-label="F = m a"'));
    expect(c.svg).toContain('aria-label="F = m over a corrected to F = m a"');
    expect(c.svg).not.toContain("NaN");
    expect(c.w).toBeGreaterThan(c.h);
    expect(correctionSvg("F = m over a", "F = m a")).toEqual(c);
  });
  it("is a freeform drawing on the board, never a take, keyed by both sides", () => {
    const item = { kind: "correction" as const, wrong: "1945", right: "1947" };
    const b = buildShape(item, "x")!;
    expect(b.type).toBe("chalk-freeform");
    expect(String(b.props.svg)).toContain("1947");
    expect(itemTitle(item)).toBe("1945 → 1947");
    expect(itemKey(item)).toBe("correction:1945|1947");
    expect(formOf(item)).toBeNull();
    expect(ITEM_KINDS).toContain("correction");
  });
});

describe("parsing write{style: correction}", () => {
  const w = (args: object) => parsePlan([call("write", { style: "correction", ...args })], BOARD).steps;
  it("wrong and right become a correction, placed right of the drawing it is about", () => {
    expect(w({ wrong: "F = m over a", right: "F = m a", at: { relation: "right_of", of: "s1" } })).toEqual([
      { do: "draw", item: { kind: "correction", wrong: "F = m over a", right: "F = m a" }, at: { relation: "right_of", of: { id: "shape:a" } } },
    ]);
    expect(w({ wrong: "1945", right: "1947" })).toEqual([{ do: "draw", item: { kind: "correction", wrong: "1945", right: "1947" } }]);
  });
  it("any other placement becomes right_of the same drawing", () => {
    expect(w({ wrong: "1945", right: "1947", at: { relation: "inside", of: "s1" } })[0]).toMatchObject({ at: { relation: "right_of", of: { id: "shape:a" } } });
  });
  it("dropped when wrong is over 6 words or right over 8, or either is missing", () => {
    expect(w({ wrong: "one two three four five six seven", right: "x" })).toEqual([]);
    expect(w({ wrong: "x", right: "one two three four five six seven eight nine" })).toEqual([]);
    expect(w({ wrong: "x" })).toEqual([]);
    expect(w({ right: "x" })).toEqual([]);
    expect(w({ wrong: "   ", right: "x" })).toEqual([]);
  });
  it("a heading or note still needs its text; the tool declares the correction fields", () => {
    expect(parsePlan([call("write", { style: "note" })], BOARD).steps).toEqual([]);
    expect(parsePlan([call("write", { style: "note", text: "pump" })], BOARD).steps).toHaveLength(1);
    const write = agentTools().find((t) => t.name === "write")!.parameters;
    expect(write.properties!.style!.enum).toContain("correction");
    expect(Object.keys(write.properties!)).toEqual(expect.arrayContaining(["wrong", "right"]));
    expect(write.required).toEqual(["style"]);
  });
});

describe("take-back phrases", () => {
  it.each(["Leave it.", "That's fine.", "That is fine", "I meant that.", "No, leave it.", "Okay, that's fine."])("%s is a take-back", (t) => {
    expect(matchCommand(t)).toBe("take_back");
  });
  it.each(["Leave it on the board for the test", "That's fine work, Rahul", "I meant that the heart pumps"])("%s is not", (t) => {
    expect(matchCommand(t)).toBeNull();
  });
});
