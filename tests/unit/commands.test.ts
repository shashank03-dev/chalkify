import { describe, expect, it } from "vitest";
import { INTERIM_SAFE, matchCommand } from "@/board/commands";

describe("matchCommand", () => {
  it.each([
    ["Zoom in.", "zoom_in"],
    ["Okay. Zoom out a bit.", "zoom_out"], // real Deepgram transcript of a spoken order
    ["okay board, zoom in please", "zoom_in"],
    ["Zoom out a bit.", "zoom_out"],
    ["Show everything.", "zoom_fit"],
    ["Zoom out all the way.", "zoom_fit"],
    ["Fit the board", "zoom_fit"],
    ["Erase the board.", "clear"],
    ["Clear everything.", "clear"],
    ["Can you wipe the whiteboard?", "clear"],
    ["Erase it all off the board", "clear"],
    ["Go back.", "back"],
    ["Back to the previous view", "back"],
    ["Undo.", "undo"],
    ["Scratch that.", "undo"],
    ["Remove that!", "undo"],
    ["Take that off.", "undo"],
  ])("%s -> %s", (text, cmd) => {
    expect(matchCommand(text)).toBe(cmd);
  });

  it.each([
    "Now we erase the error term from both sides.",
    "Let's go back to Newton's first law.",
    "If we zoom in on the cell we see a nucleus.",
    "The board of directors voted.",
    "Clear the fraction by multiplying both sides by four.",
    "Never mind.",
    "",
    "zoom in zoom in zoom in zoom in zoom in zoom in zoom in zoom in",
  ])("does not treat %j as an order", (text) => {
    expect(matchCommand(text)).toBeNull();
  });

  it("only harmless camera orders may run from interim text", () => {
    expect([...INTERIM_SAFE].sort()).toEqual(["zoom_fit", "zoom_in", "zoom_out"]);
  });
});
