"use client";
// Early access, as an object instead of a price card: a pass with a tear-off stub. When it comes into view a red
// rubber stamp lands on it ("Free") and the pass gives under the blow; what's included is ticked off in turn. It
// leans toward the pointer a little (fine pointers, motion allowed). No prices anywhere.
import { ArrowRight, Check } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { en } from "@/i18n/en";
import { SITE_ROUTES } from "@/site/routes";
import { LogoMark } from "./Logo";
import { W, Weighted } from "./Weighted";

const t = en.site.free;

export function Free() {
  const pass = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    const el = pass.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => { if (e?.isIntersecting) { setSeen(true); io.disconnect(); } }, { threshold: 0.55 });
    io.observe(el);
    if (!matchMedia("(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)").matches) return () => io.disconnect();
    let frame = 0;
    const lean = (x: number, y: number) => {
      frame = 0;
      el.style.setProperty("--rx", `${(-y * 6).toFixed(2)}deg`);
      el.style.setProperty("--ry", `${(x * 8).toFixed(2)}deg`);
    };
    const onMove = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
      if (!frame) frame = requestAnimationFrame(() => lean(x, y));
    };
    const onLeave = () => { cancelAnimationFrame(frame); frame = 0; el.style.setProperty("--rx", "0deg"); el.style.setProperty("--ry", "0deg"); };
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerleave", onLeave);
    return () => { io.disconnect(); cancelAnimationFrame(frame); el.removeEventListener("pointermove", onMove); el.removeEventListener("pointerleave", onLeave); };
  }, []);

  return (
    <section id="free" aria-labelledby="free-title" className="relative z-10 px-4 pb-28 sm:px-6 sm:pb-36">
      <div className="mx-auto grid max-w-[1200px] items-center gap-14 lg:grid-cols-[1fr_1.1fr] lg:gap-10">
        <div>
          <p className="s-eyebrow">{t.eyebrow}</p>
          <Weighted as="h2" id="free-title" label={t.label} className="s-display mt-3 text-[clamp(44px,6.4vw,96px)] text-s-ink">
            <span className="block"><W text={t.title[0]} /></span>
            <span className="block"><W text={t.title[1]} kind="serif" className="text-s-indigo" /></span>
          </Weighted>
          <p className="mt-6 max-w-[24em] text-[18px] leading-[1.5] text-s-muted">{t.text}</p>
          <Link href={SITE_ROUTES.signIn} className="s-btn s-btn-ink mt-9">
            {t.start}
            <span className="s-btn-badge" aria-hidden="true">
              <ArrowRight className="size-[18px]" strokeWidth={2.2} />
              <ArrowRight className="size-[18px]" strokeWidth={2.2} />
            </span>
          </Link>
        </div>

        <div className="pass-scene">
          <div ref={pass} data-in={seen ? "" : undefined} className="pass">
            <div className="pass-cut">
            <div className="pass-main">
              <div className="flex items-center justify-between gap-4">
                <span className="flex items-center gap-2.5">
                  <LogoMark className="size-7" large />
                  <span className="text-[13px] font-semibold uppercase tracking-[0.08em] text-s-ink-2">{t.pass}</span>
                </span>
              </div>
              <ul className="mt-6 flex flex-col gap-3">
                {t.list.map((item, i) => (
                  <li key={item} className="pass-item" style={{ "--i": i } as React.CSSProperties}>
                    <span className="pass-tick" aria-hidden="true"><Check className="size-3.5" strokeWidth={3} /></span>
                    {item}
                  </li>
                ))}
              </ul>
              <p className="mt-6 border-t border-dashed border-[rgb(20_19_16/0.14)] pt-4 text-[12.5px] font-medium uppercase tracking-[0.08em] text-s-muted"><span className="block max-[520px]:max-w-[120px]">{t.valid}</span></p>
            </div>
            <div className="pass-stub" aria-hidden="true">
              <span className="pass-admit">{t.admit}</span>
              <span className="pass-bars">{Array.from({ length: 18 }, (_, i) => <i key={i} style={{ height: `${[3, 1, 2, 1, 4, 2, 1, 3][i % 8]! * 2}px` }} />)}</span>
            </div>
            </div>
            <div className="pass-stamp" aria-hidden="true">
              <svg viewBox="0 0 200 96" focusable="false">
                <defs>
                  <filter id="stamp-ink" x="-10%" y="-10%" width="120%" height="120%">
                    <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="4" result="n" />
                    <feDisplacementMap in="SourceGraphic" in2="n" scale="3" result="d" />
                    <feTurbulence type="fractalNoise" baseFrequency="0.06" numOctaves="2" seed="9" result="m" />
                    <feColorMatrix in="m" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -1.8 1.85" result="holes" />
                    <feComposite in="d" in2="holes" operator="in" />
                  </filter>
                </defs>
                <g filter="url(#stamp-ink)" fill="none" stroke="currentColor">
                  <rect x="6" y="6" width="188" height="84" rx="14" strokeWidth="6" />
                  <rect x="17" y="17" width="166" height="62" rx="8" strokeWidth="2.5" />
                  <text x="100" y="66" textAnchor="middle" fill="currentColor" stroke="none" fontSize="46" fontWeight="800" letterSpacing="6" style={{ fontStretch: "75%" }}>{t.stamp.toUpperCase()}</text>
                </g>
              </svg>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
