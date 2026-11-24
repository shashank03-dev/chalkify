import { describe, expect, it } from "vitest";
import { DOODLES, doodleCatalog, findDoodle, renderDoodle } from "@/library/doodles";
import { ACCENT, highlightRing, layoutLabels, partGeometry, renderDoodleData, type Box, type Doodle } from "@/library/doodles/engine";
import { MOTION } from "@/canvas/animation/motion";

const VARIANTS = Array.from({ length: MOTION.boilVariants }, (_, i) => i);
const inside = (b: Box, w: number, h: number) => b.x >= 0 && b.y >= 0 && b.x + b.w <= w + 0.01 && b.y + b.h <= h + 0.01;
const overlap = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
/** Inner markup of one part's group (groups never nest). */
/** Inner markup of the first `<g attr="id">`, nested groups included. */
function group(svg: string, attr: string, id: string): string {
  const open = `<g ${attr}="${id}">`;
  const start = svg.indexOf(open);
  if (start < 0) return "";
  const i = start + open.length;
  let depth = 1;
  const re = /<g[\s>]|<\/g>/g;
  re.lastIndex = i;
  for (let m = re.exec(svg); m; m = re.exec(svg)) {
    depth += m[0] === "</g>" ? -1 : 1;
    if (depth === 0) return svg.slice(i, m.index);
  }
  return svg.slice(i);
}
// Spectrum, planets and the Earth's layers need more than two crayon colours.
const MULTICOLOUR = new Set(["prism", "solar-system", "earth-layers"]);

describe("doodle data", () => {
  it("has 45+ doodles with unique ids, titles, tags and unique part ids", () => {
    expect(DOODLES.length).toBeGreaterThanOrEqual(45);
    expect(new Set(DOODLES.map((d) => d.id)).size).toBe(DOODLES.length);
    for (const d of DOODLES) {
      expect(d.id).toMatch(/^[a-z0-9-]+$/);
      expect(d.title.length).toBeGreaterThan(0);
      expect(d.tags.length).toBeGreaterThan(0);
      expect(d.parts.length).toBeGreaterThan(1);
      expect(new Set(d.parts.map((p) => p.id)).size).toBe(d.parts.length);
      for (const p of d.parts) expect(p.id).toMatch(/^[a-z0-9_]+$/);
    }
  });

  it("is sized for the board: 400–600 px on the long side", () => {
    for (const d of DOODLES) {
      const long = Math.max(d.w, d.h);
      expect(long >= 400 && long <= 610, d.id).toBe(true);
    }
  });

  it("uses only absolute M/L/Q/C/Z paths, inks every part, and keeps fills off open lines", () => {
    for (const d of DOODLES) for (const p of d.parts) {
      expect(p.draw.some((q) => q[0] !== "t"), `${d.id}.${p.id} has ink`).toBe(true);
      for (const q of p.draw) {
        if (q[0] === "p") expect(q[1], `${d.id}.${p.id}`).toMatch(/^M[-\d. MLQCZ]+$/);
        if (q[0] === "l") expect(q[5]?.f, `${d.id}.${p.id}`).toBeUndefined();
      }
    }
  });

  it("keeps to one or two crayon accents per doodle (multicolour subjects excepted)", () => {
    for (const d of DOODLES) {
      const used = new Set(d.parts.flatMap((p) => p.draw.flatMap((q) => {
        const s = q[q.length - 1];
        return typeof s === "object" ? [s.f, s.c].filter((c) => c && c !== "ink") : [];
      })));
      if (!MULTICOLOUR.has(d.id)) expect(used.size, d.id).toBeLessThanOrEqual(2);
    }
  });

  it("every part box and anchor sits inside the doodle, and the anchor sits on its part", () => {
    for (const d of DOODLES) for (const p of d.parts) {
      const g = partGeometry(p);
      expect(inside(g.bbox, d.w, d.h), `${d.id}.${p.id} ${JSON.stringify(g.bbox)}`).toBe(true);
      const b = g.bbox;
      expect(g.anchor.x >= b.x - 2 && g.anchor.x <= b.x + b.w + 2 && g.anchor.y >= b.y - 2 && g.anchor.y <= b.y + b.h + 2, `${d.id}.${p.id} anchor`).toBe(true);
    }
  });

  it("labels never overlap each other or the drawing", () => {
    for (const d of DOODLES) {
      const spots = layoutLabels(d.parts.map((p) => ({ id: p.id, label: p.label, ...partGeometry(p) })), d.w);
      expect(spots.map((s) => s.id).sort()).toEqual(d.parts.map((p) => p.id).sort());
      for (const s of spots) expect(s.box.x + s.box.w <= 0 || s.box.x >= d.w, `${d.id}.${s.id}`).toBe(true);
      for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) {
        expect(overlap(spots[i].box, spots[j].box), `${d.id}: ${spots[i].id} / ${spots[j].id}`).toBe(false);
      }
    }
  });
});

describe("renderDoodle", () => {
  it("renders every doodle in every boil variant, with and without labels", () => {
    for (const d of DOODLES) for (const labels of [false, true]) {
      const renders = VARIANTS.map((variant) => renderDoodle(d.id, { seed: "s1", variant, labels })!);
      for (const r of renders) {
        expect(r.svg).not.toMatch(/NaN|undefined/);
        for (const p of d.parts) expect(group(r.svg, "data-part", p.id), `${d.id}.${p.id}`).toContain("<path");
        for (const p of r.parts) {
          expect(inside(p.bbox, r.w, r.h), `${d.id}.${p.id} labels=${labels}`).toBe(true);
          expect(p.anchor.x >= 0 && p.anchor.x <= r.w && p.anchor.y >= 0 && p.anchor.y <= r.h).toBe(true);
        }
        if (labels) for (const p of d.parts) expect(group(r.svg, "data-label", p.id)).toContain(`data-label="${p.label.replace(/&/g, "&amp;")}"`); // handwritten label keeps its text
      }
      // Geometry is stable across the boil so nothing jumps; only the wobble changes.
      expect(new Set(renders.map((r) => JSON.stringify([r.w, r.h, r.parts]))).size).toBe(1);
      expect(new Set(renders.map((r) => r.svg)).size).toBe(VARIANTS.length);
    }
  });

  it("is deterministic per (id, seed, variant) and the seed changes the wobble", () => {
    const a = renderDoodle("heart", { seed: "abc", variant: 1 })!;
    expect(renderDoodle("heart", { seed: "abc", variant: 1 })).toEqual(a);
    expect(renderDoodle("heart", { seed: "abc" })).toEqual(renderDoodle("heart", { seed: "abc", variant: 0 }));
    expect(renderDoodle("heart", { seed: "xyz", variant: 1 })!.svg).not.toBe(a.svg);
  });

  it("keeps the authored size without labels and grows to fit labels", () => {
    const plain = renderDoodle("plant-cell", { seed: "s" })!;
    expect([plain.w, plain.h]).toEqual([520, 380]);
    expect(plain.svg).not.toContain("data-label");
    const labelled = renderDoodle("plant-cell", { seed: "s", labels: true })!;
    expect(labelled.w).toBeGreaterThan(520);
    expect(labelled.svg).toMatch(/^<g transform="translate\(/);
    const nucleus = (r: typeof plain) => r.parts.find((p) => p.id === "nucleus")!;
    expect(nucleus(labelled).bbox.w).toBe(nucleus(plain).bbox.w);
    expect(nucleus(labelled).bbox.x).toBeGreaterThan(nucleus(plain).bbox.x);
  });

  it("draws a part's outline before its crayon fill", () => {
    const vacuole = group(renderDoodle("plant-cell", { seed: "s" })!.svg, "data-part", "vacuole");
    expect(vacuole.indexOf('stroke="currentColor"')).toBeLessThan(vacuole.indexOf(`stroke="${ACCENT.cyan}"`));
  });

  it("rings and colours highlighted parts, ignoring unknown ids", () => {
    const r = renderDoodle("eye", { seed: "s", labels: true, highlight: ["lens", "nope"] })!;
    expect(group(r.svg, "data-highlight", "lens")).toContain(`"${ACCENT.red}"`) // ink strokes are filled outlines now;
    expect(r.svg).not.toContain('data-highlight="nope"');
    expect(group(r.svg, "data-label", "lens")).toContain(`stroke="${ACCENT.red}"`);
    expect(group(r.svg, "data-label", "iris")).not.toContain(ACCENT.red);
  });

  it("keeps every highlight ring inside the doodle and the size unchanged", () => {
    for (const d of DOODLES) {
      const all = d.parts.map((p) => p.id);
      const r = renderDoodle(d.id, { seed: "s", highlight: all })!;
      expect([r.w, r.h]).toEqual([d.w, d.h]);
      for (const p of r.parts) {
        const q = highlightRing(p.bbox, d.w, d.h);
        expect(q.rx > 0 && q.ry > 0 && q.cx - q.rx >= 0 && q.cx + q.rx <= d.w && q.cy - q.ry >= 0 && q.cy + q.ry <= d.h, `${d.id}.${p.id}`).toBe(true);
        expect(r.svg).toContain(`data-highlight="${p.id}"`);
      }
    }
  });

  it("returns null for an unknown doodle", () => {
    expect(renderDoodle("unicorn", { seed: "s" })).toBeNull();
  });

  it("handles text with the default size and parts with no style", () => {
    const d: Doodle = { id: "t", title: "T", tags: ["t"], w: 400, h: 200, parts: [{ id: "a", label: "A", draw: [["c", 100, 100, 40], ["t", 100, 110, "x"]] }, { id: "b", label: "B", draw: [["l", 250, 50, 350, 150]] }] };
    const r = renderDoodleData(d, { seed: "s", labels: true });
    expect(group(r.svg, "data-part", "a")).toContain('font-size="24"');
    expect(r.parts[0].anchor.x).toBeLessThan(r.parts[1].anchor.x);
  });
});

describe("catalogue and lookup", () => {
  it("lists every doodle with its parts, compactly", () => {
    const cat = doodleCatalog();
    expect(cat.map((c) => c.id)).toEqual(DOODLES.map((d) => d.id));
    const heart = cat.find((c) => c.id === "heart")!;
    expect(Object.keys(heart)).toEqual(["id", "title", "tags", "parts"]);
    expect(heart.parts).toContainEqual({ id: "aorta", label: "aorta" });
  });

  it("finds doodles from slightly-off model output", () => {
    expect(findDoodle("heart")?.id).toBe("heart");
    expect(findDoodle(" HEART ")?.id).toBe("heart");
    expect(findDoodle("plant cell diagram")?.id).toBe("plant-cell");
    expect(findDoodle("animal_cell")?.id).toBe("animal-cell");
    expect(findDoodle("Palm trees")?.id).toBe("palm-tree");
    expect(findDoodle("a tyrannosaurus")?.id).toBe("t-rex");
    expect(findDoodle("bunsen")?.id).toBe("bunsen-burner");
    expect(findDoodle("layers of the earth")?.id).toBe("earth-layers");
    expect(findDoodle("magnet")?.id).toBe("magnet");
    expect(findDoodle("bulb")?.id).toBe("light-bulb");
  });

  it("returns null when nothing matches", () => {
    expect(findDoodle("")).toBeNull();
    expect(findDoodle("the a of")).toBeNull();
    expect(findDoodle("xylophone")).toBeNull();
  });
});
