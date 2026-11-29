"use client";
// The close, on a slate chalkboard. A dull slide ("Agenda", 1 of 48) is pinned to the board. Scroll, and the eraser
// hops off the ledge and rubs the slide away in sweeps, knocking off chalk dust; under it the line is chalked on,
// "Your next talk, drawn live.", and Start free comes up. The board is yours: a fine pointer leaves chalk marks that
// fade. Every frame of the rub is a function of scroll (src/site/erase.ts), so scrolling back puts the slide back.
// Phones: the same, shorter. Reduced motion: no slide, the line and the buttons as they end.
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { en } from "@/i18n/en";
import { markAlpha, puffs, rubPath, strands } from "@/site/erase";
import { CHARACTER_IDS } from "@/site/cast";
import { pose, poseTransform, span } from "@/site/flight";
import { SITE_ROUTES } from "@/site/routes";
import { Character } from "./Character";
import { W, Weighted } from "./Weighted";

gsap.registerPlugin(ScrollTrigger);

const t = en.site.end;
const RUB = rubPath(640, 360, 7);
const PUFFS = 26;

/** The board's timeline, as windows of the pinned scroll. */
const OUT: [number, number] = [0.06, 0.14], RUBBING: [number, number] = [0.14, 0.52], BACK: [number, number] = [0.52, 0.6];
const LINE1: [number, number] = [0.5, 0.64], LINE2: [number, number] = [0.62, 0.78], CTA: [number, number] = [0.76, 0.88];

function Slide() {
  return (
    <svg data-slide viewBox="0 0 640 360" className="end-slide" aria-hidden="true" focusable="false">
      <defs>
        <filter id="rub-edge" x="-10%" y="-10%" width="120%" height="120%">
          <feTurbulence type="fractalNoise" baseFrequency="0.09" numOctaves="2" seed="6" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="16" result="d" />
          <feGaussianBlur in="d" stdDeviation="1.8" />
        </filter>
        <mask id="end-rub" maskUnits="userSpaceOnUse" x="-60" y="-60" width="760" height="480">
          <rect x="-60" y="-60" width="760" height="480" fill="#fff" />
          <path data-rub d={RUB} fill="none" stroke="#000" strokeWidth="92" strokeLinecap="round" strokeLinejoin="round" filter="url(#rub-edge)" />
        </mask>
      </defs>
      <g mask="url(#end-rub)">
        <rect width="640" height="360" rx="8" fill="#fff" />
        <rect width="640" height="360" rx="8" fill="none" stroke="#d9dce3" />
        <text x="48" y="80" fontSize="34" fontWeight="700" fill="#1f2937" fontFamily="Calibri, Arial, sans-serif">{t.slide.title}</text>
        <rect x="48" y="96" width="76" height="5" rx="2" fill="#2f6fd0" />
        {t.slide.points.map((p, i) => (
          <g key={p}>
            <circle cx="58" cy={152 + i * 46} r="5" fill="#2f6fd0" />
            <text x="76" y={160 + i * 46} fontSize="22" fill="#374151" fontFamily="Calibri, Arial, sans-serif">{p}</text>
          </g>
        ))}
        <g transform="translate(404 128)">
          <path d="M0 0V150H180" fill="none" stroke="#9ca3af" strokeWidth="2" />
          {[62, 96, 44, 120].map((h, i) => <rect key={i} x={18 + i * 40} y={150 - h} width="26" height={h} fill={i % 2 ? "#5fa8d3" : "#1e4e8c"} />)}
        </g>
        <rect x="0" y="326" width="640" height="34" fill="#f3f4f6" />
        <text x="600" y="348" textAnchor="end" fontSize="14" fill="#9ca3af" fontFamily="Calibri, Arial, sans-serif">{t.slide.page}</text>
      </g>
      <path data-rub-guide d={RUB} fill="none" stroke="none" />
    </svg>
  );
}

export function End() {
  const section = useRef<HTMLElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  // The scroll story.
  useEffect(() => {
    const root = section.current;
    if (!root) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const q = <T extends Element>(s: string) => root.querySelector<T>(s);
    const slide = q<SVGSVGElement>("[data-slide]"), rub = q<SVGPathElement>("[data-rub]"), guide = q<SVGPathElement>("[data-rub-guide]");
    const lines = [...root.querySelectorAll<HTMLElement>("[data-chalk-line]")], cta = q<HTMLElement>("[data-cta]");
    const dust = [...root.querySelectorAll<HTMLElement>("[data-puff]")];
    const home = q<HTMLElement>('[data-ledge="eraser"]'), fig = home?.querySelector<HTMLElement>(".char") ?? null;
    if (!slide || !rub || !guide) return;
    const len = rub.getTotalLength();
    rub.style.strokeDasharray = `${len}`;

    const toScreen = (x: number, y: number) => {
      const m = slide.getScreenCTM();
      if (!m) return { x: 0, y: 0 };
      return { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f };
    };
    const render = (p: number) => {
      const all = reduced.matches;
      const e = all ? 1 : span(p, ...RUBBING);
      rub.style.strokeDashoffset = `${len * (1 - e)}`;
      slide.style.visibility = e >= 1 ? "hidden" : "";
      // The chalked line and the buttons.
      lines.forEach((l, i) => { const k = all ? 1 : span(p, ...(i === 0 ? LINE1 : LINE2)); l.style.clipPath = `inset(-0.2em ${((1 - k) * 100).toFixed(2)}% -0.2em -0.1em)`; });
      if (cta) { const k = all ? 1 : span(p, ...CTA); cta.style.opacity = k.toFixed(3); cta.style.transform = k < 1 ? `translateY(${((1 - k) * 18).toFixed(1)}px)` : ""; cta.toggleAttribute("inert", k < 0.5); }
      // The eraser: off the ledge, along the rub, back.
      const hb = home?.getBoundingClientRect();
      if (fig && hb && !all) {
        const box = { x: hb.left, y: hb.top, w: hb.width, h: hb.height };
        const head = guide.getPointAtLength(len * Math.min(1, Math.max(0, e)));
        const at = toScreen(head.x, head.y);
        const tool = { x: at.x - box.w * 0.62, y: at.y - box.h * 0.55, w: box.w * 1.25, h: box.h * 1.25 };
        const out = span(p, ...OUT), back = span(p, ...BACK);
        const pz = back > 0 ? pose(box, tool, box, back, 90, -10) : out < 1 ? pose(box, box, tool, out, 90, 10) : pose(box, tool, tool, 1);
        fig.style.transform = p <= OUT[0] ? "" : poseTransform(pz);
        // Dust where the rub has just been.
        const now = puffs(e, PUFFS);
        dust.forEach((d, k) => {
          const pf = now.find((x) => x.k === k);
          if (!pf) { d.style.opacity = "0"; return; }
          const pt = guide.getPointAtLength(len * pf.at), s = toScreen(pt.x, pt.y), r = root.getBoundingClientRect();
          d.style.opacity = pf.alpha.toFixed(3);
          d.style.width = d.style.height = `${pf.r * 2}px`;
          d.style.transform = `translate(${(s.x - r.left + pf.dx).toFixed(1)}px, ${(s.y - r.top + pf.dy).toFixed(1)}px)`;
        });
      } else if (fig) { fig.style.transform = ""; dust.forEach((d) => (d.style.opacity = "0")); }
    };
    const st = ScrollTrigger.create({ trigger: root, start: "top top", end: "bottom bottom", onUpdate: (s) => render(s.progress), onRefresh: (s) => render(s.progress) });
    const onReduced = () => render(st.progress);
    reduced.addEventListener("change", onReduced);
    render(st.progress);
    return () => { st.kill(); reduced.removeEventListener("change", onReduced); if (fig) fig.style.transform = ""; };
  }, []);

  // Chalk on the board: a fine pointer leaves marks that fade.
  useEffect(() => {
    const root = section.current, c = canvas.current, ctx = c?.getContext("2d");
    if (!root || !c || !ctx || !matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)").matches) return;
    type Mark = { x1: number; y1: number; x2: number; y2: number; at: number };
    let marks: Mark[] = [], last: { x: number; y: number } | null = null, raf = 0, w = 0, h = 0;
    const size = () => {
      const r = c.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
      w = r.width; h = r.height; c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const draw = () => {
      raf = 0;
      const now = performance.now();
      marks = marks.filter((m) => markAlpha(now - m.at) > 0);
      ctx.clearRect(0, 0, w, h);
      ctx.lineCap = "round";
      for (const m of marks) {
        const a = markAlpha(now - m.at);
        for (const s of strands(m.x1, m.y1, m.x2, m.y2)) {
          ctx.strokeStyle = `rgb(239 236 228 / ${(s.a * a).toFixed(3)})`;
          ctx.lineWidth = 1.6;
          ctx.beginPath(); ctx.moveTo(m.x1 + s.dx, m.y1 + s.dy); ctx.lineTo(m.x2 + s.dx, m.y2 + s.dy); ctx.stroke();
        }
      }
      if (marks.length) raf = requestAnimationFrame(draw);
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
      const r = c.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      const over = (e.target as Element | null)?.closest("a, button");
      if (last && !over && Math.hypot(x - last.x, y - last.y) < 80) {
        marks.push({ x1: last.x, y1: last.y, x2: x, y2: y, at: performance.now() });
        if (marks.length > 600) marks.splice(0, marks.length - 600);
        root.setAttribute("data-doodled", "");
        if (!raf) raf = requestAnimationFrame(draw);
      }
      last = over ? null : { x, y };
    };
    const onLeave = () => { last = null; };
    size();
    const ro = new ResizeObserver(size);
    ro.observe(c);
    root.addEventListener("pointermove", onMove);
    root.addEventListener("pointerleave", onLeave);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); root.removeEventListener("pointermove", onMove); root.removeEventListener("pointerleave", onLeave); };
  }, []);

  return (
    <section ref={section} aria-labelledby="end-title" data-nav-dark data-dark className="relative z-10 motion-safe:h-[260vh]">
      <div className="end-board s-grain relative motion-safe:sticky motion-safe:top-0 motion-safe:h-svh">
        <svg width="0" height="0" className="absolute" aria-hidden="true" focusable="false">
          <filter id="chalk-rough" x="-5%" y="-10%" width="110%" height="120%">
            <feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="2" seed="3" result="n" />
            <feDisplacementMap in="SourceGraphic" in2="n" scale="2.6" result="d" />
            <feTurbulence type="fractalNoise" baseFrequency="0.55" numOctaves="1" seed="11" result="g" />
            <feColorMatrix in="g" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -1.6 1.55" result="gaps" />
            <feComposite in="d" in2="gaps" operator="in" />
          </filter>
        </svg>
        <canvas ref={canvas} aria-hidden="true" className="pointer-events-none absolute inset-0 size-full" />

        <div className="relative z-[2] flex h-full flex-col items-center justify-center px-4 pb-[clamp(120px,22vh,200px)] pt-24 text-center">
          <Weighted as="h2" id="end-title" label={t.label} className="s-display text-[clamp(48px,8.4vw,136px)] text-s-chalk">
            <span data-chalk-line className="s-chalk-text block"><W text={t.line1} /></span>
            <span data-chalk-line className="s-chalk-text block"><W text={t.line2} kind="serif" className="text-[#ffd68c]" /></span>
          </Weighted>
          <div data-cta className="mt-8 flex flex-col items-center gap-6">
            <p className="text-[18px] text-s-chalk-2">{t.sub}</p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <Link href={SITE_ROUTES.signIn} className="s-btn s-btn-chalk">
                {t.start}
                <span className="s-btn-badge" aria-hidden="true">
                  <ArrowRight className="size-[18px]" strokeWidth={2.2} />
                  <ArrowRight className="size-[18px]" strokeWidth={2.2} />
                </span>
              </Link>
              <Link href={SITE_ROUTES.signIn} className="s-btn end-ghost">{t.signIn}</Link>
            </div>
          </div>
        </div>

        <div className="end-slide-wrap pointer-events-none absolute inset-x-0 top-1/2 z-[3] flex -translate-y-[58%] justify-center px-4 motion-reduce:hidden">
          <Slide />
        </div>
        {Array.from({ length: PUFFS }, (_, k) => <span key={k} data-puff aria-hidden="true" className="end-puff" />)}

        <div className="absolute inset-x-0 bottom-0 z-[4]">
          <div className="relative mx-auto flex max-w-[760px] items-end justify-center gap-[clamp(10px,3vw,40px)] px-4">
            {CHARACTER_IDS.map((id) => (
              <div key={id} data-ledge={id} className="w-[clamp(46px,6.6vw,84px)]">
                <Character id={id} />
              </div>
            ))}
            <p className="end-hint absolute -top-10 right-4 hidden items-center gap-2 text-[13px] text-s-chalk-2 lg:flex">{t.doodle}<span aria-hidden="true">↙</span></p>
          </div>
          <div className="end-ledge" aria-hidden="true" />
        </div>
      </div>
    </section>
  );
}
