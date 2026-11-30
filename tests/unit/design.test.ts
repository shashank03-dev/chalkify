import { describe, expect, it } from "vitest";
import { boiled, DIAGRAM, FORCE, GRAIN_ID, grainFilter, label, seedFrom, sketchCircle, sketchEllipse, sketchLine, sketchPath, sketchRect, vector, withoutGrain, withVariant } from "@/library/design";
import { restyle } from "@/library/svg";
import { renderComponentSvg } from "@/library/registry";
import { SEED_COMPONENTS } from "@/library/components";
import { advancePx, glyphOf, strokeWidthFor } from "@/canvas/handwriting/handwriting";
import { EMS_TECH } from "@/canvas/handwriting/emsTech";

describe("diagram design system", () => {
  it("every number in a drawing has at most one decimal (crayon fills were full floats: a character was 106 KB)", () => {
    const svg = sketchRect(10.123456, 20.987654, 140.55555, 90.33333, 3, { fill: "#A8E6C8" }) + sketchCircle(80.4444, 60.7777, 33.3333, 2, { fill: "#FFD27A" });
    expect(svg).toContain("data-fill");
    expect(svg.match(/\d\.\d{2,}/g) ?? []).toEqual([]);
  });

  it("seeds are deterministic and geometry-dependent", () => {
    expect(seedFrom(1, 2, 3)).toBe(seedFrom(1, 2, 3));
    expect(seedFrom(1, 2, 3)).not.toBe(seedFrom(1, 2, 4));
    expect(seedFrom("block")).toBeGreaterThan(0);
  });

  it("rough strokes are stable across calls (so screen, PDF and replay match)", () => {
    expect(sketchLine(0, 0, 100, 40)).toBe(sketchLine(0, 0, 100, 40));
    expect(sketchRect(0, 0, 80, 50, DIAGRAM.stroke.bold, { fill: "#eee" })).toBe(sketchRect(0, 0, 80, 50, DIAGRAM.stroke.bold, { fill: "#eee" }));
  });

  it("draws ink: tapered filled outlines in a few pieces (the draw-on steps), not plain strokes", () => {
    const s = sketchLine(0, 0, 300, 0);
    expect(s).toMatch(/^<g data-stroke="">(<path d="M[^"]+Z" fill="currentColor"\/>){3}<\/g>$/); // 300 px = 3 pieces
    expect(sketchLine(0, 0, 40, 0).match(/<path/g)).toHaveLength(1);
    expect(sketchLine(0, 0, 2000, 0).match(/<path/g)).toHaveLength(DIAGRAM.ink.maxPieces);
    expect(sketchLine(5, 5, 5, 5)).toBe(""); // nothing to draw
    expect(s).not.toMatch(/NaN/);
  });

  it("smooth curve segments join into one stroke, sharp corners stay separate strokes", () => {
    expect(sketchPath("M0 0 Q50 -40 100 0 Q150 40 200 0").match(/data-stroke/g)).toHaveLength(1);
    expect(sketchPath("M0 0 L100 0 L100 100").match(/data-stroke/g)).toHaveLength(2);
    expect(sketchRect(0, 0, 100, 60).match(/data-stroke/g)).toHaveLength(4);
  });

  it("different geometry wobbles differently", () => {
    expect(sketchLine(0, 0, 100, 0)).not.toBe(sketchLine(10, 0, 110, 0));
  });

  it("a vector has an ink shaft and a crisp solid head in its colour that pops in after it", () => {
    const v = vector(0, 0, 0, 100, DIAGRAM.stroke.vector, { stroke: FORCE.gravity });
    expect(v).toContain(`fill="${FORCE.gravity}"`); // ink and filled head
    expect(v).toMatch(/<path data-fade="" d="M[^"]+Z" fill="#E5484D"/);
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

  it("fills: colour is grained crayon, translucent is hatched shading, paper stays a solid knock-out; all under the ink", () => {
    const crayon = sketchPath("M0 0 L50 0 L50 50 Z", DIAGRAM.stroke.bold, { fill: "#ccc" });
    expect(crayon).toMatch(new RegExp(`^<g data-fill="" filter="url\\(#${GRAIN_ID}\\)"><path d="[^"]+" fill="none" stroke="#ccc" stroke-width="3" stroke-linecap="round"/>`));
    expect(crayon.indexOf("data-fill")).toBeLessThan(crayon.indexOf("data-stroke"));
    const shade = sketchRect(0, 0, 80, 50, 4, { fill: "rgba(127,127,140,0.18)" });
    expect(shade).toMatch(/^<g data-fill="" opacity="0.7"><path d="[^"]+" fill="none" stroke="rgb\(127,127,140\)"/);
    expect(sketchRect(0, 0, 80, 50, 4, { fill: "rgba(1,2,3,0.9)" })).toContain("filter="); // opaque enough: crayon
    const paper = sketchCircle(50, 50, 20, 4, { fill: DIAGRAM.paper });
    expect(paper).toMatch(/^<g data-fill=""><path d="[^"]+" fill="var\(--color-paper, #FCFBF7\)" stroke="none"\/><\/g>/);
    expect(sketchEllipse(0, 0, 30, 10, 2, { fill: "none" })).not.toContain("data-fill");
  });

  it("the grain filter is static and can be stripped for export", () => {
    expect(grainFilter()).toContain(`id="${GRAIN_ID}"`);
    expect(grainFilter()).not.toMatch(/<animate/);
    const crayon = sketchCircle(50, 50, 20, 4, { fill: "#FFB020" });
    expect(withoutGrain(crayon)).not.toContain("filter=");
    expect(withoutGrain(crayon).length).toBeLessThan(crayon.length);
  });

  it("boil variants: same seed and variant give the same SVG, different variants differ, variant 0 is the plain render", () => {
    const draw = () => sketchRect(10, 10, 120, 80, 4, { fill: "#FFB020" }) + vector(0, 0, 100, 0, 4, { seed: 7 });
    expect(withVariant(1, draw)).toBe(withVariant(1, draw));
    expect(withVariant(0, draw)).toBe(draw());
    expect(new Set([0, 1, 2].map((i) => withVariant(i, draw))).size).toBe(3);
    const b = boiled(draw);
    expect(b).toBe(`<g data-boil="3">${[0, 1, 2].map((i) => `<g data-boil-variant="${i}">${withVariant(i, draw)}</g>`).join("")}</g>`);
    expect(draw()).toBe(draw()); // the scope is restored after boiled()
    expect(() => withVariant(2, () => { throw new Error("x"); })).toThrow("x");
    expect(withVariant(0, draw)).toBe(draw()); // and after a throw
  });

  it("restyles a sticker doodle at 3x: ink strokes with crayon fills, dots kept, deterministic", () => {
    const raw = '<svg viewBox="0 0 100 100"><path d="M10 10 L90 10 L90 90 Z" fill="#F7B2B4" stroke="#1C1D22" stroke-width="3" stroke-linecap="round"/><path d="M20 80 Q50 60 80 80" fill="none" stroke="#1C1D22"/><path fill="red"/><circle cx="44" cy="37" r="2.5" fill="#1C1D22"/></svg>';
    const out = restyle(raw);
    expect(out).toMatch(/^<g transform="scale\(0\.333+\)">/);
    expect(out).toContain('<circle cx="132" cy="111" r="7.5" fill="#1C1D22"/>');
    expect(out).toContain('stroke="#F7B2B4"'); // crayon fill in the sticker colour
    expect(out).toContain('fill="#1C1D22"'); // ink in the sticker ink colour
    expect(out.match(/data-stroke/g)!.length).toBeGreaterThanOrEqual(3);
    expect(out).toBe(restyle(raw));
    expect(restyle("<svg></svg>")).toBe('<g transform="scale(0.3333333333333333)"></g>');
  });

  it("every seed component renders through rough with no NaN", () => {
    for (const c of SEED_COMPONENTS) {
      const svg = renderComponentSvg({ component: c.definition.id, version: c.definition.version, params: {} })!;
      expect(svg).toMatch(/^<svg/);
      expect(svg).not.toMatch(/NaN/);
      expect(svg).toContain("data-stroke"); // ink output
    }
  });
});
