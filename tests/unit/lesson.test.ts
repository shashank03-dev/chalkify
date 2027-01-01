import { describe, expect, it } from "vitest";
import { boardTitle, isDefaultName, lessonTitle, renamed, TITLE_MAX } from "@/board/lesson";

const heading = (title: unknown, at: unknown) => ({ meta: { heading: true, title, appear_at: at } });

describe("isDefaultName", () => {
  it("treats tldraw's and the strip's numbered names, and blanks, as nobody's choice", () => {
    for (const n of ["Page 1", "page 12", "Board 3", "  Board 2 ", "", "   "]) expect(isDefaultName(n)).toBe(true);
    for (const n of ["The water cycle", "Page", "Board one", "Board 2 recap"]) expect(isDefaultName(n)).toBe(false);
  });
});

describe("lessonTitle", () => {
  it("a name the teacher chose wins over any heading", () => {
    expect(lessonTitle("  Rivers  ", [heading("The water cycle", 1)])).toBe("Rivers");
  });

  it("a default-named board takes its earliest heading, skipping non-headings and empty titles", () => {
    expect(lessonTitle("Page 1", [{ meta: { title: "Sun" } }, heading("  ", 0), heading("Clouds", 5), heading(" The water cycle ", 2)])).toBe("The water cycle");
  });

  it("a heading without a time counts as first; a non-string title is ignored", () => {
    expect(lessonTitle("Board 2", [heading("Later", 3), heading("No time", undefined), heading(42, 0)])).toBe("No time");
    expect(lessonTitle("Board 2", [heading("First", undefined), heading("Second", undefined)])).toBe("First");
    expect(lessonTitle("Board 2", [heading("Second", 2), heading("First", 1)])).toBe("First");
  });

  it("no heading and no chosen name: nothing", () => {
    expect(lessonTitle("Page 1", [])).toBeNull();
    expect(lessonTitle("", [{ meta: {} }])).toBeNull();
  });
});

describe("renamed", () => {
  it("trims, caps the length, and falls back to the board's default name when empty", () => {
    expect(renamed("  Forces  ", "Board 1")).toBe("Forces");
    expect(renamed("   ", "Board 2")).toBe("Board 2");
    expect(renamed("x".repeat(TITLE_MAX + 10), "Board 1")).toHaveLength(TITLE_MAX);
  });
});

describe("boardTitle", () => {
  it("a board with a name of its own keeps it", () => {
    expect(boardTitle("Forces", "Newton's laws")).toBe("Forces");
  });
  it("a board with none yet takes the talk's topic from setup", () => {
    expect(boardTitle(null, "Newton's laws")).toBe("Newton's laws");
  });
  it("no name and no topic: none (the strip says Untitled talk)", () => {
    expect(boardTitle(null, null)).toBeNull();
    expect(boardTitle(null, "   ")).toBeNull();
  });
});
