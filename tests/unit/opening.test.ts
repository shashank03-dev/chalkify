import { describe, expect, it } from "vitest";
import { MORPH } from "@/canvas/animation/morph";
import { MOTION } from "@/canvas/animation/motion";
import { layOut, lookOf, openingLookOf, openingProps, MORPH_CLASS, morphCss, morphSvg, OPENING, openingSteps, openingSvg, stageOf, type OpeningCues } from "@/demo/opening";

const CUES: OpeningCues = {
  product: "Chalkify", saidAs: "chalk if eye", problem: "slide decks", line: "Say it. See it.", lineCues: ["say it see it"],
  next: { title: "How it listens", cues: ["it listens", "speech to text"] }, brand: "#3B3FD8",
};

describe("opening: which step a line reaches", () => {
  it("problem, then name, then tagline, then the first topic, each on its own line", () => {
    expect(openingSteps(CUES, null, "Nobody wants another slide deck.")).toEqual(["problem"]);
    expect(openingSteps(CUES, "problem", "So we built Chalkify.")).toEqual(["name"]);
    expect(openingSteps(CUES, "name", "Say it, and see it.")).toEqual(["line"]);
    expect(openingSteps(CUES, "line", "First, how it listens.")).toEqual(["next"]);
    expect(openingSteps(CUES, "next", "Chalkify, say it see it, it listens.")).toEqual([]); // done
  });

  it("one line can say several: every one plays, in order, so the problem is seen before it becomes the name", () => {
    expect(openingSteps(CUES, null, "Slide decks are dead, so we built Chalkify.")).toEqual(["problem", "name"]);
    expect(openingSteps(CUES, null, "This is chalk if eye. Say it, see it.")).toEqual(["name", "line"]);
    expect(openingSteps(CUES, "problem", "Chalkify: say it, see it.")).toEqual(["name", "line"]);
  });

  it("forward only; it starts only with the problem or the name; a step with no words in the pack is passed by", () => {
    expect(openingSteps(CUES, "line", "Slide decks again.")).toEqual([]);
    expect(openingSteps(CUES, null, "Say it, see it.")).toEqual([]); // a tagline alone is not an opening
    expect(openingSteps(CUES, null, "Now, how it listens.")).toEqual([]);
    expect(openingSteps(CUES, null, "Hello everyone.")).toEqual([]);
    const plain: OpeningCues = { product: "Chalkify", lineCues: [], brand: "#3B3FD8" };
    expect(openingSteps(plain, null, "Nobody likes slide decks. This is Chalkify, say it see it.")).toEqual(["name"]);
    expect(openingSteps(plain, "name", "Say it see it. It listens.")).toEqual([]);
    expect(openingSteps({ ...CUES, lineCues: [] }, "name", "say it, see it")).toEqual(["line"]); // the tagline's own words
    expect(openingSteps({ ...CUES, line: undefined }, "name", "say it see it")).toEqual([]); // cues, but no tagline to show
    expect(openingSteps(CUES, null, "Our slides decks")).toEqual(["problem"]); // "slides" says "slide"
    expect(openingSteps({ ...CUES, problem: "!!" }, null, "!!")).toEqual([]); // a problem with no words never matches
  });

  it("a step on the board is known again from its words (after a reload)", () => {
    expect(stageOf(CUES, "slide decks")).toBe("problem");
    expect(stageOf(CUES, "Chalkify")).toBe("name");
    expect(stageOf(CUES, "Say it. See it.")).toBe("line");
    expect(stageOf(CUES, "Up next: How it listens")).toBe("next");
    expect(stageOf(CUES, "something else")).toBeNull();
    expect(stageOf({ product: "Chalkify", lineCues: [], brand: "#000000" }, "slide decks")).toBeNull();
  });
});

describe("opening: how each step looks and moves", () => {
  it("the problem is grey with no underline; the name, tagline and next are in the brand with an underline; the logo goes with the name", () => {
    expect(lookOf(CUES, "problem")).toEqual({ stage: "problem", text: "slide decks", fontPx: OPENING.fontPx.problem, ink: OPENING.problemInk, underline: false });
    expect(lookOf(CUES, "name")).toMatchObject({ text: "Chalkify", ink: "#3B3FD8", underline: true });
    expect(lookOf(CUES, "next")!.text).toBe("Up next: How it listens");
    expect(lookOf({ ...CUES, logo: "<svg/>" }, "name")!.logo).toBe("<svg/>");
    expect(lookOf({ ...CUES, logo: "<svg/>" }, "line")).not.toHaveProperty("logo");
    expect(lookOf({ product: "C", lineCues: [], brand: "#000000" }, "line")).toBeNull();
  });

  it("the underline is one more stroke under the words; the logo sits right of them and widens the box", () => {
    const name = lookOf(CUES, "name")!, problem = lookOf(CUES, "problem")!;
    const n = layOut(name, "s"), p = layOut(problem, "s");
    const last = n.strokes.at(-1)!;
    const ys = n.strokes.slice(0, -1).flatMap((s) => s.pts.filter((_, i) => i % 2 === 1));
    expect(Math.min(...last.pts.filter((_, i) => i % 2 === 1))).toBeGreaterThan(Math.max(...ys) - 1);
    expect(p.strokes.length).toBe(layOut({ ...problem, underline: false }, "s").strokes.length);
    const withLogo = layOut({ ...name, logo: "<svg/>" }, "s");
    expect(withLogo.w).toBeGreaterThan(n.w);
    expect(withLogo.logo!.x).toBeGreaterThan(n.w - name.fontPx);
    const tall = layOut({ ...lookOf(CUES, "problem")!, logo: "<svg/>", fontPx: 30 }, "s");
    expect(tall.h).toBeGreaterThanOrEqual(30);
  });

  it("a step is stored as shape props and read back the same (no logo: an empty string, as tldraw props can't be undefined)", () => {
    for (const look of [lookOf(CUES, "problem")!, { ...lookOf(CUES, "name")!, logo: "<svg/>" }]) {
      const p = openingProps(look, "s", 10, 20);
      expect(p).toMatchObject({ stage: look.stage, w: 10, h: 20, seed: "s", logo: look.logo ?? "" });
      expect(openingLookOf(p)).toEqual(look);
    }
  });

  it("a resting step boils in its ink; the logo is an image, so the pack's SVG can't run anything", () => {
    const s = openingSvg({ ...lookOf(CUES, "name")!, logo: '<svg onload="x"><script>alert(1)</script></svg>' }, "s");
    expect(s.svg).toContain('stroke="#3B3FD8"');
    expect(s.svg).toContain("data-boil");
    expect(s.svg).toMatch(/<image data-logo="" [^>]*href="data:image\/svg\+xml,%3Csvg%20onload%3D%22x%22/);
    expect(s.svg).not.toContain("<script");
    expect(openingSvg(lookOf(CUES, "name")!, "s")).toEqual(openingSvg(lookOf(CUES, "name")!, "s"));
  });

  it("problem to name: two scratch frames, then the strokes move in 8 frames from grey to the brand, then the name rests", () => {
    const m = morphSvg(lookOf(CUES, "problem")!, lookOf(CUES, "name")!, "s");
    const frames = [...m.svg.matchAll(new RegExp(`class="${MORPH_CLASS.frame}" style="animation-delay:(\\d+)ms"`, "g"))].map((x) => Number(x[1]));
    expect(frames).toEqual(Array.from({ length: OPENING.scratchFrames + MORPH.frames }, (_, k) => k * MOTION.frameMs));
    expect(m.ms).toBe(frames.length * MOTION.frameMs);
    const inks = [...m.svg.matchAll(/class="chalk-mf"[^>]*><g[^>]*><path d="[^"]*" fill="none" stroke="(#[0-9A-F]{6})"/g)].map((x) => x[1]);
    expect(inks[0]).toBe(OPENING.problemInk);
    expect(inks.at(-1)).toBe("#3B3FD8");
    expect(m.svg).toContain(`class="${MORPH_CLASS.end}" style="animation-delay:${m.ms}ms"`);
    expect([m.w, m.h]).toEqual([openingSvg(lookOf(CUES, "name")!, "s").w, openingSvg(lookOf(CUES, "name")!, "s").h]);
    expect(m.svg).not.toMatch(/NaN|undefined/);
    expect(morphSvg(lookOf(CUES, "problem")!, lookOf(CUES, "name")!, "s")).toEqual(m);
  });

  it("name to tagline morphs straight; words too different to move are scribbled out (3 frames) and rewritten", () => {
    const straight = morphSvg(lookOf(CUES, "name")!, lookOf(CUES, "line")!, "s");
    expect(straight.ms).toBe(MORPH.frames * MOTION.frameMs);
    const far = morphSvg({ ...lookOf(CUES, "name")!, text: "C" }, lookOf(CUES, "next")!, "s");
    expect(far.ms).toBe((MORPH.scribbleFrames + MORPH.frames) * MOTION.frameMs);
    expect(far.svg).not.toMatch(/NaN|undefined/);
  });

  it("the stylesheet shows each frame for one frame, then the rest; under reduced motion only a short fade", () => {
    const css = morphCss();
    expect(css).toContain(`.${MORPH_CLASS.frame}{opacity:0;animation:chalk-mf-on ${MOTION.frameMs}ms step-end}`);
    expect(css).toContain(`@media (prefers-reduced-motion: reduce){.${MORPH_CLASS.frame}{display:none}.${MORPH_CLASS.end}{animation:chalk-mf-fade ${MORPH.fadeMs}ms`);
  });
});
