import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { ComponentRegistry, getComponent, isLibraryMiss, LIBRARY_MISS_THRESHOLD, registry, renderComponentSvg, searchComponents, thumbnailSvg } from "@/library/registry";
import { compareSemver, defineComponent, parseSemver } from "@/library/schema";
import { SEED_COMPONENTS } from "@/library/components";
import { STICKERS, getSticker, searchStickers } from "@/library/stickers";
import { layoutFreeform, libraryMissGhost, renderFreeformSvg } from "@/library/miss";
import type { AiActionLog } from "@/ai/log";

describe("component library", () => {
  it("seeds at least 15 distinct STEM components covering all four subjects", () => {
    const ids = new Set(SEED_COMPONENTS.map((c) => c.definition.id));
    expect(ids.size).toBeGreaterThanOrEqual(15);
    const subjects = new Set(SEED_COMPONENTS.flatMap((c) => c.definition.subject));
    for (const s of ["maths", "chemistry", "physics", "biology", "computer_science"]) expect(subjects.has(s as never)).toBe(true);
  });
  it("every definition matches the A6 shape, steps reveal real parts, and renders", () => {
    for (const c of SEED_COMPONENTS) {
      const d = c.definition;
      expect(d.renderer).toBe("svg-steps");
      expect(d.asset).toMatch(new RegExp(`^storage://components/.+/${d.version.replace(/\./g, "\\.")}/.+\\.svg$`));
      expect((d.params as { type?: string }).type).toBe("object");
      expect(d.steps.length).toBeGreaterThan(0);
      for (const s of d.steps) expect(s.say.length).toBeGreaterThan(0);
      const svg = renderComponentSvg({ component: d.id, version: d.version, params: {} })!;
      expect(svg).toMatch(/^<svg/);
      expect(svg).not.toContain("NaN");
      expect(Object.isFrozen(d)).toBe(true);
    }
  });
  it("A6 JSON params schema is derived from zod", () => {
    const d = getComponent("cmp_free_body_block", "1.0.0")!;
    expect(Object.keys((d.params as { properties: object }).properties)).toEqual(["angle_deg", "labels", "show_friction"]);
    expect(d.bbox).toEqual({ w: 640, h: 420 });
  });
  it("renders only the steps up to the current one", () => {
    const ref = { component: "cmp_free_body_block", version: "1.0.0", params: {} };
    const s0 = renderComponentSvg(ref, 0)!;
    expect(s0).toContain('data-part="block"');
    expect(s0).not.toContain('data-part="arrow_gravity"');
    expect(renderComponentSvg(ref)!).toContain('data-part="arrow_friction"');
    expect(renderComponentSvg({ ...ref, version: "9.9.9" })).toBeNull();
    expect(thumbnailSvg("cmp_bohr_atom")).toMatch(/^<svg/);
    expect(thumbnailSvg("cmp_none")).toBeNull();
  });
  it("rejects bad params at render time and bad definitions at build time", () => {
    expect(() => renderComponentSvg({ component: "cmp_free_body_block", version: "1.0.0", params: { angle_deg: 400 } })).toThrow();
    const base = { id: "cmp_x", version: "1.0.0", title: "x", subject: ["maths" as const], grade: [1], tags: [], params: z.object({}), bbox: { w: 1, h: 1 }, embedding_text: "", render: () => [{ id: "a", svg: "" }] };
    expect(() => defineComponent({ ...base, steps: [{ id: "s", reveal: ["zzz"], say: [] }] })).toThrow(/unknown part/);
    expect(() => defineComponent({ ...base, steps: [{ id: "s", reveal: ["a"], say: [], frames: 30 }] })).toThrow(/8..24/);
    expect(() => defineComponent({ ...base, version: "1.0", steps: [] })).toThrow(/semver/);
    expect(() => defineComponent({ ...base, id: "Bad", steps: [] })).toThrow(/id/);
  });
});

describe("semver pinning and migrate", () => {
  it("compares and parses semver", () => {
    expect(parseSemver("2.10.3")).toEqual([2, 10, 3]);
    expect(compareSemver("1.10.0", "1.9.9")).toBeGreaterThan(0);
    expect(compareSemver("1.0.0", "1.0.0")).toBe(0);
    expect(() => parseSemver("01.0.0")).toThrow();
  });
  it("boards keep the pinned version; latest is separate", () => {
    expect(getComponent("cmp_number_line", "1.0.0")!.version).toBe("1.0.0");
    expect(registry.latest("cmp_number_line")!.definition.version).toBe("2.0.0");
    expect(registry.versions("cmp_number_line")).toEqual(["1.0.0", "2.0.0"]);
    expect(getComponent("cmp_number_line", "3.0.0")).toBeNull();
  });
  it("published versions are immutable", () => {
    const r = new ComponentRegistry(SEED_COMPONENTS);
    expect(() => r.register(SEED_COMPONENTS[0])).toThrow(/immutable/);
  });
  it("migrate is explicit, runs the major-bump migration and validates", () => {
    const old = { component: "cmp_number_line", version: "1.0.0", params: { min: 0, max: 4, marks: [1, 3] } };
    expect(registry.canMigrate(old)).toBe(true);
    const m = registry.migrate(old);
    expect(m).toEqual({ component: "cmp_number_line", version: "2.0.0", params: { min: 0, max: 4, points: [{ value: 1 }, { value: 3 }] } });
    expect(registry.canMigrate(m)).toBe(false);
    expect(registry.migrate(m, "2.0.0").version).toBe("2.0.0");
  });
  it("migrate refuses missing steps, unknown versions and downgrades", () => {
    const r = new ComponentRegistry(SEED_COMPONENTS); // no migrations registered
    expect(() => r.migrate({ component: "cmp_number_line", version: "1.0.0", params: {} })).toThrow(/no migration/);
    expect(() => registry.migrate({ component: "cmp_number_line", version: "2.0.0", params: {} }, "1.0.0")).toThrow(/forward/);
    expect(() => registry.migrate({ component: "cmp_number_line", version: "1.5.0", params: {} })).toThrow(/unknown source/);
    expect(() => registry.migrate({ component: "cmp_nope", version: "1.0.0", params: {} })).toThrow(/unknown target/);
    r.addMigration("cmp_number_line", 1, 2, () => ({ points: "bad" }));
    expect(() => r.migrate({ component: "cmp_number_line", version: "1.0.0", params: {} })).toThrow(/invalid/);
  });
});

describe("searchComponents (top 5)", () => {
  it("finds the free-body diagram from lecture speech", () => {
    const hits = searchComponents("a block sliding down an incline with friction and the normal force", "physics", 9);
    expect(hits[0].definition.id).toBe("cmp_free_body_block");
    expect(hits.length).toBeLessThanOrEqual(5);
    expect(isLibraryMiss(hits)).toBe(false);
  });
  it("finds binary search and respects k", () => {
    expect(searchComponents("binary search on a sorted array", "computer_science", 10)[0].definition.id).toBe("cmp_binary_search");
    expect(searchComponents("array", null, null, 2)).toHaveLength(2);
    expect(searchComponents("array", null, null, 0)).toHaveLength(0);
  });
  it("returns the latest version only", () => {
    const nl = searchComponents("number line", "maths").find((h) => h.definition.id === "cmp_number_line")!;
    expect(nl.definition.version).toBe("2.0.0");
  });
  it("down-weights other subjects and grades", () => {
    const a = searchComponents("titration burette", "chemistry", 11)[0].score;
    const b = searchComponents("titration burette", "physics", 3)[0].score;
    expect(b).toBeLessThan(a);
  });
  it("misses on off-library topics and empty queries", () => {
    expect(isLibraryMiss(searchComponents("the french revolution and napoleon", "maths"))).toBe(true);
    expect(searchComponents("", null)).toEqual([]);
    expect(isLibraryMiss([])).toBe(true);
    expect(LIBRARY_MISS_THRESHOLD).toBeGreaterThan(0);
  });
});

describe("library miss fallback", () => {
  const fd = { nodes: [{ id: "a", label: "Photosynthesis" }, { id: "b", label: "Glucose" }, { id: "c", label: "Oxygen" }, { id: "a", label: "dup" }], edges: [{ from: "a", to: "b", label: "makes" }, { from: "a", to: "c" }, { from: "a", to: "zzz" }] };
  it("lays out boxes and arrows with dagre without overlaps", () => {
    const l = layoutFreeform(fd);
    expect(l.nodes).toHaveLength(3);
    expect(l.edges).toHaveLength(2);
    for (let i = 0; i < l.nodes.length; i++) for (let j = i + 1; j < l.nodes.length; j++) {
      const a = l.nodes[i], b = l.nodes[j];
      expect(a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y).toBe(false);
    }
    expect(l.nodes[0].y).toBeLessThan(l.nodes[1].y);
    const svg = renderFreeformSvg(l);
    expect(svg).toContain("Photosynthesis");
    expect(svg).toContain("makes");
  });
  it("handles an empty diagram", () => {
    expect(layoutFreeform({ nodes: [], edges: [] }).nodes).toEqual([]);
  });
  it("is always a ghost and logs the miss", () => {
    const logs: AiActionLog[] = [];
    const g = libraryMissGhost({ query: "x", freeform: fd, segment_id: "seg1", confidence: 0.7, node_id: "n1", log: (r) => logs.push(r), now: 5 });
    expect(g.kind).toBe("library_miss");
    expect(g.action.type).toBe("create");
    if (g.action.type === "create") expect(g.action.ref).toBeNull();
    expect(logs).toEqual([{ action: "library_miss", node_id: "n1", confidence: 0.7, accepted: false, dismissed: false, meta: { miss: true, stage: "planner" } }]);
  });
});

describe("stickers", () => {
  it("has at least 40 unique stickers, each with an SVG file, tags and a subject", () => {
    expect(STICKERS.length).toBeGreaterThanOrEqual(40);
    expect(new Set(STICKERS.map((s) => s.id)).size).toBe(STICKERS.length);
    for (const s of STICKERS) {
      const p = resolve(__dirname, "../../public", s.file.slice(1));
      expect(existsSync(p), s.file).toBe(true);
      expect(readFileSync(p, "utf8")).toMatch(/^<svg[^>]*viewBox="0 0 100 100"/);
      expect(s.tags.length).toBeGreaterThan(0);
      expect(s.subjects.length).toBeGreaterThan(0);
    }
  });
  it("includes every everyday object the spec names", () => {
    for (const id of ["cat", "dog", "bicycle", "car", "ball", "apple", "pizza-slice", "phone", "laptop", "beaker", "magnet", "battery", "sun", "tree", "bricks"]) expect(getSticker(id), id).not.toBeNull();
  });
  it("picks stickers by meaning", () => {
    expect(searchStickers("friction")[0].id).toMatch(/bicycle|skateboard/);
    expect(searchStickers("normal force")[0].id).toMatch(/cat|table/);
    expect(searchStickers("fractions", "maths").map((s) => s.id)).toContain("pizza-slice");
    expect(searchStickers("")).toEqual([]);
    expect(searchStickers("qwertyuiop")).toEqual([]);
    expect(getSticker("nope")).toBeNull();
  });
});

describe("say-term guard", () => {
  it("rejects say-terms made only of stop words", () => {
    const base = { id: "cmp_y", version: "1.0.0", title: "y", subject: ["maths" as const], grade: [1], tags: [], params: z.object({}), bbox: { w: 1, h: 1 }, embedding_text: "", render: () => [{ id: "a", svg: "" }] };
    expect(() => defineComponent({ ...base, steps: [{ id: "s", reveal: ["a"], say: ["here"] }] })).toThrow(/no content words/);
    expect(() => defineComponent({ ...base, steps: [{ id: "s", reveal: ["a"], say: ["right here"] }] })).not.toThrow();
  });
});
