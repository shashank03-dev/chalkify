// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { animateDrawIn, animatePartsIn, DRAW_IN, drawInMode, planReveal, useDrawIn } from "@/canvas/animation/drawIn";
import { DRAWING } from "@/canvas/animation/boil";
import { MOTION } from "@/canvas/animation/motion";

type Anim = { keyframes: Keyframe[]; opts: KeyframeAnimationOptions; cancel: ReturnType<typeof vi.fn>; onfinish: (() => void) | null };

/** jsdom has neither WAAPI nor SVG geometry: give elements what a browser would. */
function rig(html: string, lengths: Record<string, number | "throw"> = {}) {
  document.body.innerHTML = `<div id="root">${html}</div>`;
  const root = document.getElementById("root")!;
  const anims: (Anim & { el: Element })[] = [];
  for (const el of [root, ...root.querySelectorAll("*")]) {
    (el as unknown as { animate: unknown }).animate = (keyframes: Keyframe[], opts: KeyframeAnimationOptions) => {
      const a = { keyframes, opts, cancel: vi.fn(), onfinish: null, el };
      anims.push(a);
      return a;
    };
    const id = el.getAttribute("id");
    if (["path", "line", "circle", "rect"].includes(el.tagName.toLowerCase())) {
      (el as unknown as { getTotalLength: () => number }).getTotalLength = () => {
        const v = id ? lengths[id] : 100;
        if (v === "throw") throw new Error("no geometry");
        return v ?? 100;
      };
    }
  }
  return { root, anims };
}

describe("drawInMode", () => {
  it("animates only drawings that appeared just now", () => {
    expect(drawInMode(1000, 1000 + DRAW_IN.windowMs, false)).toBe("draw");
    expect(drawInMode(1000, 1001 + DRAW_IN.windowMs, false)).toBe("none"); // reload: no replay
    expect(drawInMode(1000, 1000, true)).toBe("fade"); // reduced motion
    expect(drawInMode(undefined, 1000, false)).toBe("none"); // hand-drawn / old shapes
    expect(drawInMode(10_000, 1000, false)).toBe("none"); // clock skew far in the future
  });
});

describe("planReveal", () => {
  const S = (steps: number) => ({ kind: "stroke" as const, steps });
  const cap = MOTION.maxRevealMs / MOTION.frameMs;

  it("runs strokes one after another in whole frames, each over its own steps", () => {
    const { slots, frames } = planReveal([S(2), S(3), S(1)]);
    expect(slots).toEqual([{ start: 0, frames: 2 }, { start: 2, frames: 3 }, { start: 5, frames: 1 }]);
    expect(frames).toBe(6);
  });

  it("caps a stroke at DRAW_IN.maxSteps frames and gives an empty one a frame", () => {
    expect(planReveal([S(9), S(0)]).slots).toEqual([{ start: 0, frames: DRAW_IN.maxSteps }, { start: DRAW_IN.maxSteps, frames: 1 }]);
  });

  it("fills start when the next stroke ends, other fades when the previous one ends", () => {
    const { slots, frames } = planReveal([{ kind: "fade", steps: 1 }, { kind: "fill", steps: 1 }, S(2), { kind: "fade", steps: 1 }, S(1), { kind: "fill", steps: 1 }]);
    expect(slots.map((x) => x.start)).toEqual([0, 2, 0, 2, 2, 3]); // trailing fill has no stroke after: previous one
    expect(slots[0].frames).toBe(DRAW_IN.fadeFrames);
    expect(frames).toBe(3 + DRAW_IN.fadeFrames);
  });

  it("squeezes start frames past the cap, never the strokes, and stays inside MOTION.maxRevealMs", () => {
    const units = Array.from({ length: 200 }, (_, i) => (i % 5 === 4 ? { kind: "fade" as const, steps: 1 } : S(3)));
    const { slots, frames } = planReveal(units);
    expect(frames).toBeLessThanOrEqual(cap);
    const strokes = slots.filter((_, i) => units[i].kind === "stroke");
    expect(strokes.every((x) => x.frames === 3 && Number.isInteger(x.start))).toBe(true);
    expect(strokes.map((x) => x.start)).toEqual([...strokes.map((x) => x.start)].sort((x, y) => x - y)); // pen order kept
  });

  it("an empty drawing has no frames", () => {
    expect(planReveal([])).toEqual({ slots: [], frames: 0 });
  });
});

describe("animateDrawIn", () => {
  const frames = (a: Anim) => [Number(a.opts.delay) / MOTION.frameMs, Number(a.opts.duration) / MOTION.frameMs];

  it("reveals variant 0 stroke by stroke in whole 10 fps frames; fills, text, images and cards pop in after their stroke", () => {
    vi.useFakeTimers();
    const { root, anims } = rig(`<svg><g data-boil="3"><g data-boil-variant="0">
      <g data-fill="" id="fill"><path d="M0 0" fill="none" stroke="#fa0"/></g>
      <g data-stroke="" id="s1"><path id="p1" fill="#000"/><path id="p2" fill="#000"/><path id="p3" fill="#000"/></g>
      <text id="t">F</text>
      <path id="dash" d="M0 0L10 0" fill="none" stroke="currentColor"/>
      <g stroke="red" fill="none"><line id="ln"/></g>
      <path id="solid" fill="#eee"/>
    </g><g data-boil-variant="1"><path id="v1" fill="none" stroke="#000"/></g></g></svg><img id="img" src="x.svg"/><div id="card" data-fade="">card</div>`, { dash: 250, ln: 100 });
    const cancel = animateDrawIn(root, "draw");
    const by = (id: string) => anims.find((a) => a.el.id === id)!;
    expect(anims.some((a) => a.el.id === "v1")).toBe(false); // other variants are not drawn on
    // Pieces of one stroke: one per frame.
    expect(["p1", "p2", "p3"].map((id) => frames(by(id)))).toEqual([[0, 1], [1, 1], [2, 1]]);
    expect(by("p1").opts.easing).toBe("steps(1, jump-start)");
    // The fill under the stroke appears when that stroke ends; text after the stroke before it.
    expect(frames(by("fill"))).toEqual([3, DRAW_IN.fadeFrames]);
    expect(frames(by("t"))).toEqual([3, DRAW_IN.fadeFrames]);
    // A plain stroke: stepped dash reveal, 3 steps for 250 px.
    expect(frames(by("dash"))).toEqual([3, 3]);
    expect(by("dash").opts.easing).toBe("steps(3, jump-start)");
    expect(by("dash").keyframes[0]).toEqual({ strokeDashoffset: 250 });
    expect(frames(by("ln"))).toEqual([6, 1]); // stroke and fill="none" inherited from the group
    expect(frames(by("solid"))).toEqual([7, DRAW_IN.fadeFrames]);
    expect(frames(by("img"))).toEqual([7, DRAW_IN.fadeFrames]);
    expect(frames(by("card"))).toEqual([7, DRAW_IN.fadeFrames]);
    for (const a of anims) expect(a.opts.fill).toBe("backwards");
    // Boil waits for the last frame.
    expect(root.hasAttribute(DRAWING)).toBe(true);
    vi.advanceTimersByTime(9 * MOTION.frameMs - 1);
    expect(root.hasAttribute(DRAWING)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(root.hasAttribute(DRAWING)).toBe(false);
    // Dash style is restored when the stroke finishes, and everything on cancel.
    const dash = document.getElementById("dash") as unknown as SVGElement;
    expect(dash.style.strokeDasharray).toBe("250");
    by("dash").onfinish?.();
    expect(dash.style.strokeDasharray).toBe("");
    const ln = document.getElementById("ln") as unknown as SVGElement;
    expect(ln.style.strokeDasharray).toBe("100");
    cancel();
    expect(ln.style.strokeDasharray).toBe("");
    for (const a of anims) expect(a.cancel).toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("cancel during the draw-on undoes it fully (StrictMode runs effects twice)", () => {
    vi.useFakeTimers();
    const { root } = rig(`<svg><path stroke="#000" fill="none"/></svg>`);
    animateDrawIn(root, "draw")();
    expect(root.hasAttribute(DRAWING)).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it("strokes with no length, broken geometry or zero width are not strokes; elements without WAAPI are skipped", () => {
    const { root, anims } = rig(`<svg><path id="zero" stroke="#000" fill="none"/><path id="bad" stroke="#000"/><path id="throws" stroke="#000" fill="none"/><path id="w0" stroke="#000" stroke-width="0" fill="#000"/><path id="ok" stroke="#000" fill="none"/><circle id="none" fill="none"/><g data-stroke=""></g><path id="noanim" fill="#000"/><path id="nodash" stroke="#000" fill="none"/></svg>`, { zero: 0, bad: "throw", throws: "throw" });
    (document.getElementById("noanim") as unknown as { animate?: unknown }).animate = undefined;
    (document.getElementById("nodash") as unknown as { animate?: unknown }).animate = undefined;
    animateDrawIn(root, "draw");
    expect(anims.map((a) => a.el.id)).toEqual(["bad", "w0", "ok", "ok"]); // bad and w0 paint a fill: they pop in
    // ok draws on with a dash, and stays hidden until its first frame (no lone round-cap dot before it starts)
    expect(anims.map((a) => "opacity" in a.keyframes[0]!)).toEqual([true, true, false, true]);
  });

  it("fade mode fades the whole drawing briefly; none does nothing; no WAAPI is tolerated", () => {
    const f = rig(`<svg><path stroke="#000" fill="none"/></svg>`);
    animateDrawIn(f.root, "fade");
    expect(f.anims).toHaveLength(1);
    expect(f.anims[0]!.opts.duration).toBe(DRAW_IN.reducedFadeMs);
    expect(f.root.hasAttribute(DRAWING)).toBe(false);
    const n = rig(`<svg><path stroke="#000" fill="none"/></svg>`);
    animateDrawIn(n.root, "none")();
    expect(n.anims).toHaveLength(0);
    const bare = rig(`<svg></svg>`);
    (bare.root as unknown as { animate?: unknown }).animate = undefined;
    expect(() => animateDrawIn(bare.root, "fade")()).not.toThrow();
  });
});

describe("animatePartsIn", () => {
  const grown = `<svg><g data-boil="3">
    <g data-boil-variant="0"><g data-part="a"><path id="a0" stroke="#000" fill="none"/></g><g data-part="c"><path id="c0" stroke="#000" fill="none"/></g></g>
    <g data-boil-variant="1"><g data-part="a"><path id="a1" stroke="#000" fill="none"/></g><g data-part="c"><path id="c1" stroke="#000" fill="none"/></g></g>
  </g><g data-part="plain"><path id="p" stroke="#000" fill="none"/></g></svg>`;

  it("draws on only the new parts, in boil variant 0, and holds the boil until they are drawn", () => {
    vi.useFakeTimers();
    const { root, anims } = rig(grown);
    const cancel = animatePartsIn(root, ["c"], "draw");
    expect([...new Set(anims.map((a) => a.el.id))]).toEqual(["c0"]); // not the old node, not the hidden variant
    expect(root.hasAttribute(DRAWING)).toBe(true);
    vi.advanceTimersByTime(MOTION.maxRevealMs);
    expect(root.hasAttribute(DRAWING)).toBe(false);
    cancel();
    vi.useRealTimers();
  });

  it("a part outside the boil variants is found too; cancel stops it and lets the boil run", () => {
    vi.useFakeTimers();
    const { root, anims } = rig(grown);
    const cancel = animatePartsIn(root, ["plain"], "draw");
    expect([...new Set(anims.map((a) => a.el.id))]).toEqual(["p"]);
    cancel();
    expect(root.hasAttribute(DRAWING)).toBe(false);
    for (const a of anims) expect(a.cancel).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it("nothing to draw: unknown parts or no motion leave the drawing as it is", () => {
    const { root, anims } = rig(grown);
    animatePartsIn(root, ["gone"], "draw")();
    animatePartsIn(root, ["c"], "none")();
    expect(anims).toHaveLength(0);
    expect(root.hasAttribute(DRAWING)).toBe(false);
  });
});

describe("useDrawIn", () => {
  function Probe({ at }: { at: unknown }) {
    const ref = useDrawIn<HTMLDivElement>(at);
    return <div ref={ref} />;
  }
  it("animates once on mount for a fresh drawing and respects reduced motion", () => {
    const calls: string[] = [];
    const orig = HTMLElement.prototype.animate;
    HTMLElement.prototype.animate = function () { calls.push("animate"); return { cancel() {}, onfinish: null } as unknown as Animation; };
    window.matchMedia = ((q: string) => ({ matches: q.includes("reduce") })) as unknown as typeof window.matchMedia;
    const { rerender, unmount } = render(<Probe at={Date.now()} />);
    rerender(<Probe at={Date.now()} />); // no replay on re-render
    expect(calls).toEqual(["animate"]); // fade of the root (reduced motion)
    unmount();
    render(<Probe at={0} />); // old drawing: nothing
    expect(calls).toHaveLength(1);
    HTMLElement.prototype.animate = orig;
  });
  it("does nothing without a mounted element", () => {
    function Unattached() {
      useDrawIn(Date.now());
      return null;
    }
    expect(() => render(<Unattached />)).not.toThrow();
  });
});
