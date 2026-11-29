"use client";
// Dust in the air, drawn as flakes with WebGL (./dustGl.ts): drifting in the hero, falling through the footer. Where
// each mote is comes from src/site/dust.ts (three depths, parallax with the page, seeded); this gives it a body. Far
// motes are fine, sharp crumbs; near ones bigger, soft and out of focus; every one tumbles, catching the light as it
// turns, and smears a little when it moves fast. A rare one is a clump. Runs only while on screen and the tab is
// visible; with reduced motion it draws one still frame. Without WebGL there is no dust (it is decoration only).
// Hidden from assistive tech, never catches the pointer.
import { useEffect, useRef } from "react";
import { makeDust, moteAt, pushFrom, type DustMode, type Mote } from "@/site/dust";
import { Flakes, FLOATS, pack } from "./dustGl";

/** Colours by mote tint: [up to tint, rgb 0..1, alpha far, alpha near]. */
type Palette = [number, [number, number, number], number, number][];
const rgb = (r: number, g: number, b: number): [number, number, number] => [r / 255, g / 255, b / 255];
/** On frost paper: fine grey dust, a touch cool, like motes in window light. */
const ON_PAPER: Palette = [[0.8, rgb(96, 106, 124), 0.34, 0.16], [1, rgb(70, 78, 96), 0.4, 0.18]];
/** On slate: chalk dust, mostly white, now and then yellow chalk. */
const ON_SLATE: Palette = [[0.92, rgb(246, 248, 252), 0.5, 0.34], [1, rgb(255, 214, 140), 0.45, 0.3]];

function colourOf(m: Mote, p: Palette): [readonly [number, number, number], number] {
  const c = p.find(([up]) => m.tint <= up) ?? p[p.length - 1]!;
  return [c[1], c[2] + (c[3] - c[2]) * m.z];
}

export function Dust({ mode, count, seed = 7, className = "", tone = "paper" }: { mode: DustMode; count: number; seed?: number; className?: string; tone?: "paper" | "slate" }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const gl = canvas.getContext("webgl", { premultipliedAlpha: true, alpha: true, antialias: false });
    if (!gl || gl.isContextLost()) return;
    let flakes: Flakes;
    try { flakes = new Flakes(gl); } catch { return; }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const fine = matchMedia("(hover: hover) and (pointer: fine)").matches;
    const palette = tone === "slate" ? ON_SLATE : ON_PAPER;
    const motes = makeDust(count, seed);
    const arr = new Float32Array(motes.length * FLOATS);
    let w = 0, h = 0, dpr = 1, raf = 0, visible = false, start = performance.now(), dead = false;
    const pointer = { x: -1e4, y: -1e4 };
    const top = () => canvas.getBoundingClientRect().top + scrollY;
    let originTop = 0;

    const size = () => {
      const r = canvas.getBoundingClientRect();
      dpr = Math.min(2, devicePixelRatio || 1);
      w = r.width; h = r.height;
      canvas.width = Math.max(1, Math.round(w * dpr)); canvas.height = Math.max(1, Math.round(h * dpr));
      gl.viewport(0, 0, canvas.width, canvas.height);
      originTop = top();
    };
    const DT = 1 / 30;
    const draw = (t: number) => {
      if (dead) return;
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      const scrolled = Math.max(0, scrollY - (originTop - innerHeight));
      let n = 0;
      for (const m of motes) {
        const p = moteAt(m, t, mode, scrolled, h), q = moteAt(m, t - DT, mode, scrolled, h);
        let x = p.x * w, y = p.y * h;
        if (mode === "drift" && fine) { const d = pushFrom(x, y, pointer.x, pointer.y); x += d.dx * (0.4 + m.z); y += d.dy * (0.4 + m.z); }
        // Velocity from where it was a moment ago (a wrap at the edge is a jump, not speed).
        let vx = (p.x - q.x) * w / DT, vy = (p.y - q.y) * h / DT;
        if (Math.abs(vx) > w || Math.abs(vy) > h) { vx = 0; vy = 0; }
        const [col, a] = colourOf(m, palette);
        // A rare clump; otherwise the mote's own size, a little larger near.
        const clump = m.tint > 0.965 && m.z > 0.4;
        const s = (clump ? m.r * 2.4 : m.r * (0.8 + m.z * 0.6)) * dpr * 1.5;
        pack(arr, n++, {
          x: x * dpr, y: y * dpr, size: s, alpha: a, rgb: col, seed: m.phase * 13.7,
          rot: m.phase + t * (m.tint - 0.5) * 3.2, vx: vx * dpr, vy: vy * dpr,
          blur: m.z > 0.7 ? 0.75 : m.z > 0.4 ? 0.25 : 0.04,
        });
      }
      flakes.draw(arr, n, canvas.width, canvas.height);
    };
    const loop = (now: number) => {
      raf = 0;
      if (!visible || document.hidden || dead) return;
      draw((now - start) / 1000);
      raf = requestAnimationFrame(loop);
    };
    const run = () => { if (!raf && visible && !still && !dead) raf = requestAnimationFrame(loop); };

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
      dead = true;
      cancelAnimationFrame(raf);
      ro.disconnect(); io.disconnect();
      document.removeEventListener("visibilitychange", onVis);
      removeEventListener("pointermove", onMove);
      flakes.destroy();
    };
  }, [mode, count, seed, tone]);

  return <canvas ref={ref} aria-hidden="true" className={`pointer-events-none ${className}`} />;
}
