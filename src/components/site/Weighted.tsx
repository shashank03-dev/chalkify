"use client";
// A heading whose letters change weight as the pointer comes near (src/site/weight.ts). Screen readers get the plain
// `label`; the split letters are hidden from them. Only with a fine pointer and motion allowed; otherwise the letters
// just sit at their resting weight. Letter centres are measured once and again on resize, not every frame.
import { gsap } from "gsap";
import { Fragment, useEffect, useRef, type ElementType, type ReactNode } from "react";
import { lettersOf, SANS, SERIF, weightAt, type WeightRun } from "@/site/weight";

type Kind = "sans" | "serif";
const RUNS: Record<Kind, WeightRun> = { sans: SANS, serif: SERIF };

/** One run of letters in one family. Words never break inside; lines break between words. */
export function W({ text, kind = "sans", className = "" }: { text: string; kind?: Kind; className?: string }) {
  return (
    <span data-w-run={kind} className={`${kind === "serif" ? "s-serif" : ""} ${className}`} style={{ "--w": RUNS[kind].rest } as React.CSSProperties}>
      {lettersOf(text).map((word, i) => (
        <Fragment key={i}>
          {i > 0 && " "}
          <span className="inline-block whitespace-nowrap">
            {word.map((ch, j) => <span key={j} className="w-ch">{ch}</span>)}
          </span>
        </Fragment>
      ))}
    </span>
  );
}

interface Letter { el: HTMLElement; run: WeightRun; cx: number; cy: number; last: number; set: (v: number) => void }

export function Weighted({ as: Tag = "h2", label, id, className = "", children }: { as?: ElementType; label: string; id?: string; className?: string; children: ReactNode }) {
  const root = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const fine = matchMedia("(hover: hover) and (pointer: fine)"), still = matchMedia("(prefers-reduced-motion: reduce)");
    if (!fine.matches || still.matches) return;

    let letters: Letter[] = [], seen = false, frame = 0, measureFrame = 0;
    const pointer = { x: -1e6, y: -1e6, on: false };

    const build = () => {
      letters = [...el.querySelectorAll<HTMLElement>("[data-w-run]")].flatMap((runEl) => {
        const run = RUNS[(runEl.dataset.wRun as Kind) ?? "sans"] ?? SANS;
        return [...runEl.querySelectorAll<HTMLElement>(".w-ch")].map((ch) => ({
          el: ch, run, cx: 0, cy: 0, last: run.rest,
          set: gsap.quickTo(ch, "--w", { duration: 0.4, ease: "power2.out" }) as (v: number) => void,
        }));
      });
    };
    const update = () => {
      frame = 0;
      if (!seen || !pointer.on) return;
      for (const l of letters) {
        const w = weightAt(l.run, Math.hypot(pointer.x - l.cx, pointer.y - l.cy));
        if (Math.abs(w - l.last) < 1) continue;
        l.last = w;
        l.set(w);
      }
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    // A fresh measure (fonts in, a resize, coming into view) re-applies the weights for a pointer that's resting.
    const measure = () => {
      measureFrame = 0;
      for (const l of letters) {
        const r = l.el.getBoundingClientRect();
        l.cx = r.left + r.width / 2 + scrollX;
        l.cy = r.top + r.height / 2 + scrollY;
      }
      if (pointer.on) schedule();
    };
    const remeasure = () => { if (!measureFrame) measureFrame = requestAnimationFrame(measure); };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
      pointer.x = e.clientX + scrollX; pointer.y = e.clientY + scrollY; pointer.on = true;
      schedule();
    };
    // Scrolling moves the page under a still pointer: keep its page position current.
    let lastScroll = { x: scrollX, y: scrollY };
    const onScroll = () => {
      pointer.x += scrollX - lastScroll.x; pointer.y += scrollY - lastScroll.y;
      lastScroll = { x: scrollX, y: scrollY };
      schedule();
    };
    const onLeave = () => { pointer.on = false; for (const l of letters) { l.last = l.run.rest; l.set(l.run.rest); } };

    build();
    measure();
    const io = new IntersectionObserver(([e]) => { seen = !!e?.isIntersecting; if (seen) remeasure(); });
    io.observe(el);
    const ro = new ResizeObserver(remeasure);
    ro.observe(el);
    void document.fonts?.ready.then(remeasure);
    addEventListener("pointermove", onMove, { passive: true });
    addEventListener("scroll", onScroll, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      io.disconnect(); ro.disconnect();
      cancelAnimationFrame(frame); cancelAnimationFrame(measureFrame);
      removeEventListener("pointermove", onMove);
      removeEventListener("scroll", onScroll);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      for (const l of letters) { gsap.killTweensOf(l.el); l.el.style.removeProperty("--w"); }
    };
  }, []);

  return (
    <Tag ref={root} id={id} className={className}>
      <span className="sr-only">{label}</span>
      <span aria-hidden="true">{children}</span>
    </Tag>
  );
}
