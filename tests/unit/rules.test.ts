// The LIVE RULES blocks sent word for word in the live prompt. Where the local rule files are present (they are not
// in the repo), each block must also match its file exactly.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { agentPrompt } from "@/board/tools";
import { COMPOSITION_RULES } from "@/board/rules/composition";
import { CORRECTION_RULES } from "@/board/rules/corrections";
import { ROADMAP_RULES } from "@/board/rules/roadmap";
import { liveRules, RULE_BLOCKS } from "@/board/rules";

const file = (name: string) => new URL(`../../.claude/skills/${name}/SKILL.md`, import.meta.url);
const skill = (name: string) => readFileSync(file(name), "utf8");
const local = existsSync(file("board-corrections"));

describe("live rules", () => {
  it.skipIf(!local).each([
    ["board-composition", COMPOSITION_RULES],
    ["board-corrections", CORRECTION_RULES],
    ["roadmap", ROADMAP_RULES],
  ])("%s: the module is the local file's LIVE RULES block, word for word", (name, block) => {
    expect(liveRules(skill(name))).toBe(block);
  });

  it("the prompt holds every block word for word, after STYLE and before EXAMPLES", () => {
    const p = agentPrompt();
    for (const b of RULE_BLOCKS) {
      expect(p).toContain(b);
      expect(p.indexOf(b)).toBeGreaterThan(p.indexOf("\nSTYLE\n"));
      expect(p.indexOf(b)).toBeLessThan(p.indexOf("\nEXAMPLES"));
    }
  });

  it.skipIf(!local)("an edited rule line no longer matches its block", () => {
    const edited = skill("board-corrections").replace("at least 0.9 sure", "at least 0.8 sure");
    expect(liveRules(edited)).not.toBe(CORRECTION_RULES);
  });

  it("the block is the text between the markers, trimmed", () => {
    expect(liveRules("intro\n<!-- LIVE RULES START -->\n  - one rule\n  - two\n<!-- LIVE RULES END -->\nrest")).toBe("- one rule\n  - two");
  });

  it("a file with no markers, or an end before its start, has no block", () => {
    expect(() => liveRules("no markers here")).toThrow(/LIVE RULES/);
    expect(() => liveRules("<!-- LIVE RULES END -->\n<!-- LIVE RULES START -->")).toThrow(/LIVE RULES/);
  });
});
