// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { animateDrawIn, DRAW_IN, drawInMode, useDrawIn } from "@/canvas/animation/drawIn";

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

describe("animateDrawIn", () => {
  it("draws strokes in DOM order with stroke-dash, fades fills, text, images and cards, then cleans up", () => {
    const { root, anims } = rig(`<svg>
      <path id="a" d="M0 0L10 0" fill="none" stroke="currentColor"/>
      <path id="fill" d="M0 0" fill="#eee" stroke="none"/>
      <text>F</text>
      <line id="b" stroke="red"/>
      <g></g>
    </svg><img src="x.svg"/><div data-fade="">card</div>`);
    const cancel = animateDrawIn(root, "draw");
    const strokes = anims.filter((a) => "strokeDashoffset" in a.keyframes[0]!);
    const fades = anims.filter((a) => "opacity" in a.keyframes[0]!);
    expect(strokes.map((a) => a.el.id)).toEqual(["a", "b"]);
    expect(fades).toHaveLength(4); // fill path, text, img, card
    const delays = anims.map((a) => Number(a.opts.delay));
    expect(delays).toEqual([...delays].sort((x, y) => x - y)); // pen moves forward through the drawing
    expect(Math.max(...delays) + Number(strokes[0]!.opts.duration)).toBeLessThanOrEqual(DRAW_IN.totalMs);
    const a = document.getElementById("a") as unknown as SVGElement;
    expect(a.style.strokeDasharray).toBe("100");
    strokes[0]!.onfinish?.();
    expect(a.style.strokeDasharray).toBe("");
    const b = document.getElementById("b") as unknown as SVGElement;
    expect(b.style.strokeDasharray).toBe("100");
    cancel();
    expect(b.style.strokeDasharray).toBe("");
    for (const x of anims) expect(x.cancel).toHaveBeenCalled();
  });

  it("skips strokes with no length or broken geometry, and elements without WAAPI", () => {
    const { root, anims } = rig(`<svg><path id="zero" stroke="#000"/><path id="bad" stroke="#000"/><path id="ok" stroke="#000"/><circle stroke="none"/></svg>`, { zero: 0, bad: "throw" });
    (document.querySelector("circle") as unknown as { animate?: unknown }).animate = undefined;
    (document.getElementById("zero") as unknown as { animate?: unknown }).animate = undefined; // in the order list, no WAAPI
    animateDrawIn(root, "draw");
    expect(anims.map((a) => a.el.id)).toEqual(["ok"]);
  });

  it("a single stroke starts at once; many strokes stay within the duration bounds", () => {
    const one = rig(`<svg><path stroke="#000"/></svg>`);
    animateDrawIn(one.root, "draw");
    expect(one.anims[0]!.opts).toMatchObject({ delay: 0, duration: DRAW_IN.maxStrokeMs });
    const many = rig(`<svg>${'<path stroke="#000"/>'.repeat(50)}</svg>`);
    animateDrawIn(many.root, "draw");
    expect(many.anims[0]!.opts.duration).toBe(DRAW_IN.minStrokeMs);
  });

  it("fade mode fades the whole drawing briefly; none does nothing; no WAAPI is tolerated", () => {
    const f = rig(`<svg><path stroke="#000"/></svg>`);
    animateDrawIn(f.root, "fade");
    expect(f.anims).toHaveLength(1);
    expect(f.anims[0]!.opts.duration).toBe(DRAW_IN.reducedFadeMs);
    const n = rig(`<svg><path stroke="#000"/></svg>`);
    animateDrawIn(n.root, "none")();
    expect(n.anims).toHaveLength(0);
    const bare = rig(`<svg></svg>`);
    (bare.root as unknown as { animate?: unknown }).animate = undefined;
    expect(() => animateDrawIn(bare.root, "fade")()).not.toThrow();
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
