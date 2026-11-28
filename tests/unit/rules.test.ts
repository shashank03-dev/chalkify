// Each skill's LIVE RULES block is copied word for word into the live prompt (spec section 9). These tests fail
// when a skill and its rules module, or the prompt, differ.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { agentPrompt } from "@/board/tools";
import { COMPOSITION_RULES } from "@/board/rules/composition";
import { CORRECTION_RULES } from "@/board/rules/corrections";
import { ROADMAP_RULES } from "@/board/rules/roadmap";
import { liveRules, RULE_BLOCKS } from "@/board/rules";

const skill = (name: string) => readFileSync(new URL(`../../.claude/skills/${name}/SKILL.md`, import.meta.url), "utf8");

describe("live rules", () => {
  it.each([
    ["board-composition", COMPOSITION_RULES],
    ["board-corrections", CORRECTION_RULES],
    ["roadmap", ROADMAP_RULES],
  ])("%s: the module is the skill's LIVE RULES block, word for word", (name, block) => {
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

  it("an edited skill line no longer matches its block", () => {
    const edited = skill("board-corrections").replace("at least 0.9 sure", "at least 0.8 sure");
    expect(liveRules(edited)).not.toBe(CORRECTION_RULES);
  });

  it("a skill with no markers, or an end before its start, has no block", () => {
    expect(() => liveRules("no markers here")).toThrow(/LIVE RULES/);
    expect(() => liveRules("<!-- LIVE RULES END -->\n<!-- LIVE RULES START -->")).toThrow(/LIVE RULES/);
  });
});
