"use client";
// Chalk dust on a canvas (src/site/dust.ts): drifting in the hero, falling over the chalkboard. Three depths, the near
// motes soft and blurred, each moving with the page by its depth. Runs only while on screen and the tab is visible;
// with reduced motion it draws one still frame. Decorative: hidden from assistive tech, never catches the pointer.
import { useEffect, useRef } from "react";
import { makeDust, moteAt, pushFrom, type DustMode, type Mote } from "@/site/dust";

/** Colours by mote tint: [up to tint, rgb, alpha at far, alpha at near]. */
type Palette = [number, string, number, number][];
const ON_PAPER: Palette = [
  [0.42, "120 112 96", 0.28, 0.16],
  [0.66, "59 63 216", 0.32, 0.18],
  [0.84, "255 176 32", 0.55, 0.3],
  [1, "20 19 16", 0.22, 0.1],
];
const ON_SLATE: Palette = [
  [0.86, "239 236 228", 0.34, 0.42],
  [0.95, "255 214 140", 0.38, 0.4],
  [1, "190 196 250", 0.36, 0.38],
];

function colourOf(m: Mote, p: Palette): [string, number] {
  const c = p.find(([up]) => m.tint <= up) ?? p[p.length - 1]!;
  return [c[1], c[2] + (c[3] - c[2]) * m.z];
}

/** A soft round sprite per colour, so near motes read as out of focus without a canvas blur filter. */
function sprite(rgb: string): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = 64;
  const g = c.getContext("2d")!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, `rgb(${rgb} / 1)`);
  grad.addColorStop(0.35, `rgb(${rgb} / 0.55)`);
  grad.addColorStop(1, `rgb(${rgb} / 0)`);
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return c;
}

export function Dust({ mode, count, seed = 7, className = "", tone = "paper" }: { mode: DustMode; count: number; seed?: number; className?: string; tone?: "paper" | "slate" }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const fine = matchMedia("(hover: hover) and (pointer: fine)").matches;
    const palette = tone === "slate" ? ON_SLATE : ON_PAPER;
    const motes = makeDust(count, seed);
    const sprites = new Map(palette.map(([, rgb]) => [rgb, sprite(rgb)]));
    let w = 0, h = 0, raf = 0, visible = false, start = performance.now();
    const pointer = { x: -1e4, y: -1e4 };
    const top = () => canvas.getBoundingClientRect().top + scrollY;
    let originTop = 0;

    const size = () => {
      const r = canvas.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
      w = r.width; h = r.height;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      originTop = top();
    };
    const draw = (t: number) => {
      ctx.clearRect(0, 0, w, h);
      const scrolled = Math.max(0, scrollY - (originTop - innerHeight));
      for (const m of motes) {
        const p = moteAt(m, t, mode, scrolled, h);
        let x = p.x * w, y = p.y * h;
        if (mode === "drift" && fine) { const d = pushFrom(x, y, pointer.x, pointer.y); x += d.dx * (0.4 + m.z); y += d.dy * (0.4 + m.z); }
        const [rgb, a] = colourOf(m, palette);
        if (m.z > 0.7) {
          const s = m.r * 4.2;
          ctx.globalAlpha = a;
          ctx.drawImage(sprites.get(rgb)!, x - s / 2, y - s / 2, s, s);
        } else {
          ctx.globalAlpha = a;
          ctx.fillStyle = `rgb(${rgb})`;
          ctx.beginPath();
          ctx.arc(x, y, m.r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    };
    const loop = (now: number) => {
      raf = 0;
      if (!visible || document.hidden) return;
      draw((now - start) / 1000);
      raf = requestAnimationFrame(loop);
    };
    const run = () => { if (!raf && visible && !still) raf = requestAnimationFrame(loop); };

    size();
    draw(0);
    const ro = new ResizeObserver(() => { size(); draw(still ? 0 : (performance.now() - start) / 1000); });
    ro.observe(canvas);
    const io = new IntersectionObserver(([e]) => { visible = !!e?.isIntersecting; if (visible) { originTop = top(); run(); } });
    io.observe(canvas);
    const onVis = () => { if (!document.hidden) { start = performance.now() - 1000 * 3; run(); } };
    const onMove = (e: PointerEvent) => { const r = canvas.getBoundingClientRect(); pointer.x = e.clientX - r.left; pointer.y = e.clientY - r.top; };
    document.addEventListener("visibilitychange", onVis);
    if (fine && mode === "drift") addEventListener("pointermove", onMove, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect(); io.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      removeEventListener("pointermove", onMove);
    };
  }, [mode, count, seed, tone]);

  return <canvas ref={ref} aria-hidden="true" className={`pointer-events-none ${className}`} />;
}
