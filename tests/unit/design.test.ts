import { describe, expect, it } from "vitest";
import { DIAGRAM, FORCE, label, seedFrom, sketchLine, sketchPath, sketchRect, vector } from "@/library/design";
import { renderComponentSvg } from "@/library/registry";
import { SEED_COMPONENTS } from "@/library/components";
import { advancePx, glyphOf, strokeWidthFor } from "@/canvas/handwriting/handwriting";
import { EMS_TECH } from "@/canvas/handwriting/emsTech";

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

  it("labels are handwritten strokes over a paper-coloured halo, deterministic per text and position", () => {
    const t = label(10, 10, "mg", 24, "start", FORCE.gravity);
    expect(t).toContain('data-label="mg"');
    expect(t).toContain('font-size="24"');
    expect(t).not.toContain("<text");
    const paths = t.match(/<path [^>]*>/g)!;
    expect(paths[0]).toContain(`stroke="${DIAGRAM.paper}"`); // one halo path under the ink
    expect(paths.slice(1).every((p) => p.includes(`stroke="${FORCE.gravity}"`) && p.includes('fill="none"'))).toBe(true);
    expect(paths.length - 1).toBe(EMS_TECH.m[1].length + EMS_TECH.g[1].length);
    expect(label(10, 10, "mg", 24, "start", FORCE.gravity)).toBe(t);
    const strokesOnly = (svg: string) => svg.replace(/transform="[^"]*"/, "");
    expect(strokesOnly(label(10, 50, "mg", 24, "start", FORCE.gravity))).not.toBe(strokesOnly(t)); // seeded by position too
    expect(label(0, 0, "<a & b>")).toContain('data-label="&lt;a &amp; b&gt;"');
    expect(label(0, 0, "")).not.toContain("<path");
  });

  it("label anchors: start at x, middle centred on x, end ending at x", () => {
    const tx = (svg: string) => Number(/translate\(([-\d.]+)/.exec(svg)![1]);
    const w = advancePx("Force", 20);
    const start = tx(label(100, 50, "Force", 20, "start")), mid = tx(label(100, 50, "Force", 20)), end = tx(label(100, 50, "Force", 20, "end"));
    expect(start - mid).toBeCloseTo(w / 2, 0);
    expect(mid - end).toBeCloseTo(w / 2, 0);
    expect(label(100, 50, "Force", 20, "middle", "currentColor", 400)).toContain(`stroke-width="${Math.round(strokeWidthFor(20) * 10) / 10}"`);
  });

  it("every seed component's labels are written with real glyphs, never the '?' fallback", () => {
    const unescape = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
    for (const c of SEED_COMPONENTS) {
      const svg = renderComponentSvg({ component: c.definition.id, version: c.definition.version, params: {} })!;
      for (const [, text] of svg.matchAll(/data-label="([^"]*)"/g)) for (const ch of unescape(text)) if (ch !== "?" && ch.trim()) expect(glyphOf(ch), `${c.definition.id}: ${ch}`).not.toBe(EMS_TECH["?"]);
    }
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
