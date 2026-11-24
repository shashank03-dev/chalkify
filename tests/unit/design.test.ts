import { describe, expect, it } from "vitest";
import { DIAGRAM, FORCE, label, seedFrom, sketchLine, sketchPath, sketchRect, vector } from "@/library/design";
import { renderComponentSvg } from "@/library/registry";
import { SEED_COMPONENTS } from "@/library/components";

describe("diagram design system", () => {
  it("seeds are deterministic and geometry-dependent", () => {
    expect(seedFrom(1, 2, 3)).toBe(seedFrom(1, 2, 3));
    expect(seedFrom(1, 2, 3)).not.toBe(seedFrom(1, 2, 4));
    expect(seedFrom("block")).toBeGreaterThan(0);
  });

  it("rough strokes are stable across calls (so screen, PDF and replay match)", () => {
    expect(sketchLine(0, 0, 100, 40)).toBe(sketchLine(0, 0, 100, 40));
    expect(sketchRect(0, 0, 80, 50, DIAGRAM.stroke.bold, { fill: "#eee" })).toBe(sketchRect(0, 0, 80, 50, DIAGRAM.stroke.bold, { fill: "#eee" }));
  });

  it("actually roughens: a drawn line is a wobbly curve, not the straight input", () => {
    const s = sketchLine(0, 0, 100, 0);
    expect(s).toContain("<path");
    expect(s).toContain("C"); // rough emits cubic-bezier segments
    expect(s).not.toMatch(/NaN/);
  });

  it("different geometry wobbles differently", () => {
    expect(sketchLine(0, 0, 100, 0)).not.toBe(sketchLine(10, 0, 110, 0));
  });

  it("a vector has a sketchy shaft and a crisp solid head in its colour", () => {
    const v = vector(0, 0, 0, 100, DIAGRAM.stroke.vector, { stroke: FORCE.gravity });
    expect(v).toContain(`fill="${FORCE.gravity}"`); // filled head
    expect(v).toContain(`stroke="${FORCE.gravity}"`);
    expect(v).not.toMatch(/NaN/);
  });

  it("labels carry a paper-coloured halo for legibility", () => {
    const t = label(10, 10, "mg", 24, "start", FORCE.gravity);
    expect(t).toContain("paint-order=\"stroke\"");
    expect(t).toContain("mg");
  });

  it("fills emit a fill path, strokes a stroke path", () => {
    const filled = sketchPath("M0 0 L50 0 L50 50 Z", DIAGRAM.stroke.bold, { fill: "#ccc" });
    expect(filled).toContain('fill="#ccc"');
    expect(filled).toContain('stroke="currentColor"');
  });

  it("every seed component renders through rough with no NaN", () => {
    for (const c of SEED_COMPONENTS) {
      const svg = renderComponentSvg({ component: c.definition.id, version: c.definition.version, params: {} })!;
      expect(svg).toMatch(/^<svg/);
      expect(svg).not.toMatch(/NaN/);
      expect(svg).toContain("<path"); // rough output
    }
  });
});
