// Brand colours (src/setup/brand.ts): the verdicts, the same as the local check-palette script where it is present
// (it is not in the repo), and the pack palette made from the colours found on a presenter's site or logo.
import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { brandPalette, check, palette } from "@/setup/brand";
import { HOUSE_PALETTE } from "@/setup/demo";
import { checkPack } from "@/demo/pack";

const SAMPLES = ["#1DB954", "#191414", "#FFD400", "#E5484D", "#3B3FD8", "#ffffff", "#0A1F44", "#7FFFD4", "#F0F", "nope", "#2A2DA8", "#90EE90", "#87CEFA", "#E6E6FA", "#FFB6C1", "#EE82EE", "#F5DEB3", "#C0FF80"];

describe("brand colours", () => {
  const script = new URL("../../.claude/skills/brand-palette/scripts/check-palette.mjs", import.meta.url);
  it.skipIf(!existsSync(script))("gives exactly what the local check-palette.mjs gives (kept in step)", async () => {
    const mjs = (await import(/* @vite-ignore */ script.href)) as { palette(x: string[]): unknown[] };
    expect(palette(SAMPLES)).toEqual(mjs.palette(SAMPLES));
  });
  it("passes, adjusts, replaces and flags", () => {
    expect(check("#3B3FD8").verdict).toBe("pass");
    expect(check("#FFD400")).toMatchObject({ verdict: "adjusted", fill: "#FFD400" }); // darkened for strokes; the fill keeps the yellow
    expect(check("#191414").verdict).toBe("replaced");
    expect(check("#0A1F44").verdict).toBe("adjusted"); // a near-black navy, lightened
    expect(check("#E5484D").ringClash).toBe(true);
    expect(check("x").verdict).toBe("invalid");
  });
  it("the pack palette: the first usable colour is the brand, the next the accent; a red brand moves the ring; none usable is the house palette", () => {
    const r = brandPalette([{ hex: "#1DB954", from: "logo" }, { hex: "#191414", from: "css" }, { hex: "#FFD400", from: "css-variable" }, { hex: "#000", from: "css" }]);
    expect(r.checked.map((c) => [c.from, c.verdict])).toEqual([["logo", "adjusted"], ["css", "replaced"], ["css-variable", "adjusted"]]);
    expect(r.palette.brand).toBe(r.checked[0]!.use);
    expect(r.palette.accent).toBe(r.checked[2]!.use);
    expect(brandPalette([{ hex: "#E5484D", from: "theme-color" }]).palette).toMatchObject({ ring: "#2563EB" });
    expect(brandPalette([]).palette).toEqual(HOUSE_PALETTE);
    expect(brandPalette([{ hex: "#777777", from: "css" }]).palette).toEqual(HOUSE_PALETTE);
    // Whatever comes out passes the pack's own colour checks.
    for (const hex of SAMPLES) {
      const pal = brandPalette([{ hex, from: "css" }, { hex: "#FFD400", from: "css" }]).palette;
      const pack = { schema: 1, pack: { version: 1, locked: false }, product: { name: "Acme", oneLiner: "Does things", palette: pal }, talk: { minutes: 5, explainShare: 0.8, audience: "devs" }, glossary: [], facts: [], topics: [], inventory: [] };
      expect(checkPack(pack).ok, hex).toBe(true);
    }
  });
});
