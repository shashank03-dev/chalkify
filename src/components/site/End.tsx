"use client";
// The close: a real chalkboard hung on the page. A wooden frame, a slate that has been used (old rubbing in wide arcs,
// a ghost of the last lesson, chalk haze in the corners), and a tray along the bottom with chalk sticks and the five
// helpers standing on it. Scroll, and the line is written on the slate in WebGL chalk (./chalkGl.ts), word by word,
// dust falling off the writing onto the tray; then Start free comes up. Rubbing the letters knocks more dust off, and
// a fine pointer leaves chalk marks on the slate that fade. Every frame of the writing is a function of scroll, so
// scrolling back takes it off again. Phones: the same, smaller. Reduced motion: written, buttons up, no dust.
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { en } from "@/i18n/en";
import { markAlpha, strands } from "@/site/erase";
import { CHARACTER_IDS } from "@/site/cast";
import { span } from "@/site/flight";
import { SITE_ROUTES } from "@/site/routes";
import { ChalkWords, useChalk } from "./Chalk";
import { Character } from "./Character";

gsap.registerPlugin(ScrollTrigger);

const t = en.site.end;

/** The board's timeline, as windows of the pinned scroll. */
const WRITE: [number, number] = [0.04, 0.66], CTA: [number, number] = [0.64, 0.82];

/** What an old lesson leaves on a slate: wide eraser arcs and a ghost of the writing, all faint. */
function Used() {
  return (
    <svg aria-hidden="true" focusable="false" className="end-used" viewBox="0 0 1200 640" preserveAspectRatio="xMidYMid slice">
      <defs>
        <filter id="end-smear" x="-10%" y="-10%" width="120%" height="120%">
          <feTurbulence type="fractalNoise" baseFrequency="0.012 0.06" numOctaves="3" seed="4" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="40" result="d" />
          <feGaussianBlur in="d" stdDeviation="9" />
        </filter>
        <filter id="end-ghost" x="-5%" y="-20%" width="110%" height="140%">
          <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="9" result="g" />
          <feColorMatrix in="g" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 -2.2 1.5" result="holes" />
          <feComposite in="SourceGraphic" in2="holes" operator="in" result="c" />
          <feGaussianBlur in="c" stdDeviation="1.6" />
        </filter>
      </defs>
      <g filter="url(#end-smear)" fill="none" stroke="#f6f8fc" strokeLinecap="round">
        <path d="M80 140 C300 60 520 210 760 120 S1080 90 1160 170" strokeWidth="90" opacity="0.05" />
        <path d="M40 330 C260 250 500 400 740 300 S1060 280 1180 360" strokeWidth="110" opacity="0.045" />
        <path d="M120 520 C340 450 600 590 860 500 S1080 480 1150 540" strokeWidth="80" opacity="0.04" />
      </g>
      <g filter="url(#end-ghost)" fill="#f6f8fc" opacity="0.07" fontFamily="var(--font-site-serif), Georgia, serif" fontStyle="italic">
        <text x="70" y="92" fontSize="54">The water cycle</text>
        <text x="860" y="560" fontSize="38">H₂O → cloud</text>
        <path d="M120 120 C260 132 380 128 440 118" stroke="#f6f8fc" strokeWidth="5" fill="none" />
        <circle cx="1030" cy="150" r="52" stroke="#f6f8fc" strokeWidth="5" fill="none" />
      </g>
    </svg>
  );
}

export function End() {
  const section = useRef<HTMLElement>(null);
  const slate = useRef<HTMLDivElement>(null);
  const chalk = useRef<HTMLCanvasElement>(null);
  const marks = useRef<HTMLCanvasElement>(null);
  // Dust settles where the slate meets the tray.
  const write = useChalk({ host: slate, canvas: chalk, mode: "scroll", floor: () => (slate.current?.getBoundingClientRect().height ?? Infinity) - 3, sprinkle: 3 });

  // The scroll story: the line written, then the buttons.
  useEffect(() => {
    const root = section.current;
    if (!root) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const cta = root.querySelector<HTMLElement>("[data-cta]");
    const render = (p: number) => {
      const all = reduced.matches;
      const w = all ? 1 : span(p, ...WRITE);
      write.current(w);
      root.dataset.write = w.toFixed(3);
      if (cta) {
        const k = all ? 1 : span(p, ...CTA);
        cta.style.opacity = k.toFixed(3);
        cta.style.filter = k < 1 ? `blur(${((1 - k) * 8).toFixed(2)}px)` : "";
        cta.style.transform = k < 1 ? `translateY(${((1 - k) * 22).toFixed(1)}px)` : "";
        cta.toggleAttribute("inert", k < 0.5);
      }
    };
    const st = ScrollTrigger.create({ trigger: root, start: "top top", end: "bottom bottom", onUpdate: (s) => render(s.progress), onRefresh: (s) => render(s.progress) });
    const onReduced = () => render(st.progress);
    reduced.addEventListener("change", onReduced);
    render(st.progress);
    return () => { st.kill(); reduced.removeEventListener("change", onReduced); };
  }, [write]);

  // Chalk on the slate: a fine pointer leaves marks that fade.
  useEffect(() => {
    const root = slate.current, c = marks.current, ctx = c?.getContext("2d");
    if (!root || !c || !ctx || !matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)").matches) return;
    type Mark = { x1: number; y1: number; x2: number; y2: number; at: number };
    let list: Mark[] = [], last: { x: number; y: number } | null = null, raf = 0, w = 0, h = 0;
    const size = () => {
      const r = c.getBoundingClientRect(), dpr = Math.min(2, devicePixelRatio || 1);
      w = r.width; h = r.height; c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const draw = () => {
      raf = 0;
      const now = performance.now();
      list = list.filter((m) => markAlpha(now - m.at) > 0);
      ctx.clearRect(0, 0, w, h);
      ctx.lineCap = "round";
      for (const m of list) {
        const a = markAlpha(now - m.at);
        for (const s of strands(m.x1, m.y1, m.x2, m.y2)) {
          ctx.strokeStyle = `rgb(246 248 252 / ${(s.a * a).toFixed(3)})`;
          ctx.lineWidth = 1.6;
          ctx.beginPath(); ctx.moveTo(m.x1 + s.dx, m.y1 + s.dy); ctx.lineTo(m.x2 + s.dx, m.y2 + s.dy); ctx.stroke();
        }
      }
      if (list.length) raf = requestAnimationFrame(draw);
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
      const r = c.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      const over = (e.target as Element | null)?.closest("a, button");
      if (last && !over && Math.hypot(x - last.x, y - last.y) < 80) {
        list.push({ x1: last.x, y1: last.y, x2: x, y2: y, at: performance.now() });
        if (list.length > 600) list.splice(0, list.length - 600);
        section.current?.setAttribute("data-doodled", "");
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
    <section ref={section} aria-labelledby="end-title" className="relative z-10 motion-safe:h-[230vh]">
      <div className="end-room relative flex h-svh min-h-[560px] flex-col px-3 pb-6 pt-[88px] sm:px-6 motion-safe:sticky motion-safe:top-0">
        <div className="end-frame relative mx-auto flex w-full max-w-[1280px] flex-1 flex-col">
          <div ref={slate} data-dark className="end-slate relative flex-1 overflow-hidden">
            <Used />
            <canvas ref={marks} aria-hidden="true" className="pointer-events-none absolute inset-0 size-full" />
            <div className="relative z-[2] flex h-full flex-col items-center justify-center px-4 pb-10 text-center">
              <h2 id="end-title" className="end-line s-display text-[clamp(44px,8vw,128px)]">
                <span className="sr-only">{t.label}</span>
                <span aria-hidden="true" data-chalk-text>
                  <ChalkWords text={t.line1} className="block" />
                  <ChalkWords text={t.line2} colour="#ffd68c" className="s-serif block" />
                </span>
              </h2>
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
            <canvas ref={chalk} data-chalk-canvas aria-hidden="true" className="pointer-events-none absolute inset-0 z-[3] size-full" />
            <p className="end-hint absolute bottom-4 right-5 z-[2] hidden items-center gap-2 text-[13px] text-s-chalk-2 lg:flex">{t.doodle}<span aria-hidden="true">↙</span></p>
          </div>

          {/* The tray: chalk, a felt eraser, and the helpers standing on the ledge. */}
          <div className="end-tray" data-dark aria-hidden="true">
            <span className="end-stick" style={{ left: "9%", rotate: "-4deg" }} />
            <span className="end-stick end-stick-y" style={{ left: "15%", width: 34, rotate: "6deg" }} />
            <span className="end-stick end-stick-p" style={{ right: "12%", width: 26, rotate: "-8deg" }} />
            <span className="end-felt" style={{ right: "18%" }} />
            <div className="absolute inset-x-0 bottom-[14px] flex items-end justify-center gap-[clamp(8px,2.4vw,34px)]">
              {CHARACTER_IDS.map((id) => (
                <div key={id} className="w-[clamp(40px,5.6vw,74px)]"><Character id={id} /></div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
