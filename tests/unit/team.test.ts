import { describe, expect, it } from "vitest";
import { HEAD_PART, memberPart, namedIn, safePhoto, TEAM, teamSvg, type TeamCues } from "@/demo/team";

const C: TeamCues = { product: "Chalkify", brand: "#3B3FD8", members: [
  { name: "Asha Rao", role: "engineer" }, { name: "Ben Ito", saidAs: "benny" }, { name: "Ben Ross" }, { name: "Chen Wei", photo: "https://example.com/chen.jpg" },
] };

describe("team: who a line names", () => {
  it("by full name, how it's said, or a first name no other teammate shares, in the order said; each once", () => {
    expect(namedIn(C, [], "This is Chen and Asha.").map((m) => m.name)).toEqual(["Chen Wei", "Asha Rao"]);
    expect(namedIn(C, [], "benny and Ben Ross").map((m) => m.name)).toEqual(["Ben Ito", "Ben Ross"]);
    expect(namedIn(C, [], "and Ben").map((m) => m.name)).toEqual([]); // two Bens: a first name alone says neither
    expect(namedIn(C, ["Asha Rao"], "Asha and Chen Wei").map((m) => m.name)).toEqual(["Chen Wei"]); // already drawn
    expect(namedIn(C, [], "Ashanti spoke").map((m) => m.name)).toEqual([]); // whole words only
    expect(namedIn({ ...C, members: [{ name: "!!" }] }, [], "!!")).toEqual([]);
  });
  it("only web addresses and site paths are photos", () => {
    expect(safePhoto("https://example.com/a.jpg")).toBe("https://example.com/a.jpg");
    expect(safePhoto("/team/asha.jpg")).toBe("/team/asha.jpg");
    for (const bad of [undefined, "", "javascript:alert(1)", "//evil.com/a.jpg", "data:image/png;base64,AAA", 'https://x.com/a.jpg" onload="x', "team/a.jpg"]) expect(safePhoto(bad)).toBeUndefined();
  });
});

describe("team: the drawing", () => {
  const draw = (n: number, extra: object = {}) => teamSvg({ product: "Chalkify", brand: "#3B3FD8", members: Array.from({ length: n }, (_, i) => ({ name: `Member ${i}`, ...(i === 0 ? { role: "founder" } : {}) })), ...extra }, "s1");

  it("a part per member, 6 a row then a second row; the header part first; deterministic, no NaN", () => {
    const t = draw(8);
    expect(t.parts.map((p) => p.id)).toEqual(Array.from({ length: 8 }, (_, i) => memberPart(i)));
    expect(t.parts[5]!.bbox.y).toBe(t.parts[0]!.bbox.y);
    expect(t.parts[6]!.bbox.y).toBeGreaterThan(t.parts[0]!.bbox.y);
    expect(t.parts[6]!.bbox.x).toBe(t.parts[0]!.bbox.x);
    expect(t.w).toBeGreaterThanOrEqual(6 * TEAM.cellW);
    for (const p of t.parts) expect(p.bbox.x + p.bbox.w <= t.w && p.bbox.y + p.bbox.h <= t.h).toBe(true);
    const first = t.svg.slice(0, t.svg.indexOf('data-boil-variant="1"'));
    expect(first.indexOf(`data-part="${HEAD_PART}"`)).toBeLessThan(first.indexOf(`data-part="${memberPart(0)}"`));
    expect(t.svg).not.toMatch(/NaN|undefined/);
    expect(draw(8)).toEqual(t);
    expect(draw(1).w).toBeGreaterThanOrEqual(TEAM.cellW); // one member: one cell
  });

  it("each member: name, the brand-coloured underline that curls into the circle, the person sketch, role; initial without a photo", () => {
    const one = draw(1).svg;
    const m = one.slice(one.indexOf(`data-part="${memberPart(0)}"`), one.indexOf('data-boil-variant="1"'));
    expect(m).toContain('data-label="Member 0"');
    expect(m).toContain('data-label="founder"');
    expect(m).toContain('data-label="M"'); // the initial, as there is no photo
    expect(m).toMatch(/fill="#3B3FD8"/); // the curl's ink
    expect(m).toContain(`scale(${((TEAM.r * 1.9) / 100).toFixed(3)})`); // the person sketch, sized to the circle
  });

  it("a photo is clipped to the circle and fades in; the logo is an image beside the product name; unsafe photos are not shown", () => {
    const t = teamSvg({ product: "Chalkify", brand: "#3B3FD8", logo: "<svg onload=\"x\"/>", members: [{ name: "Chen Wei", photo: "https://example.com/chen.jpg" }, { name: "Eve", photo: "javascript:alert(1)" }] }, "s1").svg;
    expect(t).toMatch(/<clipPath id="team-s1-0"><circle [^>]*\/><\/clipPath><image data-fade="" href="https:\/\/example\.com\/chen\.jpg"[^>]*clip-path="url\(#team-s1-0\)"/);
    expect(t).not.toContain('data-label="C"'); // a photo: no initial
    expect(t).not.toContain("javascript");
    expect(t).toContain('data-label="E"');
    expect(t).toMatch(/<image data-fade="" [^>]*href="data:image\/svg\+xml,%3Csvg%20onload/);
    expect(teamSvg({ product: "A very long product name", brand: "#3B3FD8", members: [{ name: "X" }] }, "s").w).toBeGreaterThan(TEAM.cellW); // the header can be the widest
  });
});
