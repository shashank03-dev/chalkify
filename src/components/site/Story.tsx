"use client";
// How it works, told by scrolling. On an indigo stage sits the board, in a browser window, with a dock of five
// helpers on its left. On a wide screen the hero's characters fly into that dock as the stage comes up; then, pinned,
// each helper in turn hops out onto the board and does its job while you scroll: the mic hears the opening line and
// the title is written, the marker draws the rain, the arrow rings the sun, the eraser rubs out a wrong tree, the
// clapper rolls the recording and the MP4 is ready. The step list on the left is a cast call: the helper at work stands up in a card with what was
// said, a line under it filling as its step plays; done helpers sit back with a chalk tick. A step can be picked.
// Every frame is a function of scroll progress (src/site/flight.ts), so scrolling back plays it backwards.
// Phones: the dock's own copies hop out (no flight). Reduced motion: not pinned, every job shown done.
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useEffect, useRef, type MutableRefObject } from "react";
import { en } from "@/i18n/en";
import { CHARACTER_IDS, type CharacterId } from "@/site/cast";
import { clamp01, pose, poseTransform, span, type Box } from "@/site/flight";
import { stepAt, typed } from "@/site/story";
import { Stage, Window } from "@/vendor/stageshow";
import { act, Character } from "./Character";
import { InkDrawing } from "./InkDrawing";
import { LogoMark } from "./Logo";
import { smooth } from "./SmoothScroll";
import { Chars, RiseHeading, useRise, Words } from "./Rise";

gsap.registerPlugin(ScrollTrigger);

const t = en.site.story;
type Size = { w: number; h: number };
export type StorySizes = Record<"heading" | "rain" | "point" | "tree", Size>;
type Scrub = MutableRefObject<((p: number) => void) | null>;

const box = (el: Element | null): Box | null => {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
};
const shift = (b: Box, dx: number, dy: number): Box => ({ ...b, x: b.x + dx, y: b.y + dy });

/** The board, drawn at its design size inside the stage (wide 900 x 600; compact 360 x 476). */
function Board({ sizes, refs }: { sizes: StorySizes; refs: Record<"heading" | "rain" | "point" | "tree", Scrub> }) {
  return (
    <Stage width={900} height={600} compact={{ below: 640, width: 360, height: 476 }} className="story-stage">
      {(_s, _rect, layout) => {
        const wide = layout === "wide";
        return (
          <>
          <Window url={<span className="story-url">chalkify.app/board</span>} urlShape="pill" className="story-window" body={{ className: "story-body dot-paper-site" }}>
            <div className="story-strip">
              <LogoMark className="size-[22px]" large />
              {t.board}
            </div>
            <div className="story-dock" role="presentation">
              {CHARACTER_IDS.map((id) => (
                <span key={id} data-slot={`dock-${id}`} className="story-slot">
                  <Character id={id} copy interactive={false} />
                </span>
              ))}
            </div>
            <div className="story-ink story-heading"><InkDrawing name="heading" {...sizes.heading} mode="scrub" scrub={refs.heading} className="w-full" /></div>
            <div className="story-ink story-rain"><InkDrawing name="rain" {...sizes.rain} mode="scrub" scrub={refs.rain} className="w-full" /></div>
            <div className="story-ink story-sun"><InkDrawing name="point" {...sizes.point} mode="scrub" scrub={refs.point} className="w-full" /></div>
            <div className="story-ink story-tree"><InkDrawing name="tree" {...sizes.tree} mode="scrub" scrub={refs.tree} className="w-full" /></div>
            {/* Where each helper stands to do its job. */}
            {CHARACTER_IDS.map((id) => <span key={id} data-spot={id} className={`story-spot story-spot-${id}`} />)}
            <div className="story-toast" data-took>{t.took}</div>
            <div className="story-bottom">
              <div className="story-caption"><span data-caption>{t.steps[0].said}</span><i aria-hidden="true" /></div>
              <div className="story-dockbar">
                <div data-listen className="story-mic">
                  <span className="level story-level" data-level>
                    {Array.from({ length: wide ? 14 : 10 }, (_, i) => <i key={i} style={{ height: `${30 + ((i * 37) % 70)}%` }} />)}
                  </span>
                  <span className="story-stop"><i /></span>
                </div>
                <div data-timeline className="story-timeline">
                  <span className="story-play" />
                  <span className="story-wave">
                    {Array.from({ length: wide ? 40 : 22 }, (_, i) => <i key={i} style={{ height: `${22 + ((i * 53) % 78)}%` }} />)}
                    <b data-head />
                  </span>
                </div>
              </div>
            </div>
          </Window>
          <div data-mp4 className="story-mp4"><span>MP4</span>{t.mp4}</div>
          </>
        );
      }}
    </Stage>
  );
}

export function Story({ sizes }: { sizes: StorySizes }) {
  const section = useRef<HTMLElement>(null);
  const head = useRef<HTMLDivElement>(null);
  useRise(head, { start: "top 70%", trigger: () => section.current });
  const heading = useRef<((p: number) => void) | null>(null);
  const rain = useRef<((p: number) => void) | null>(null);
  const point = useRef<((p: number) => void) | null>(null);
  const tree = useRef<((p: number) => void) | null>(null);

  useEffect(() => {
    const root = section.current;
    if (!root) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const wide = matchMedia("(min-width: 1024px) and (prefers-reduced-motion: no-preference)");
    const html = document.documentElement;
    const q = <T extends Element>(s: string) => root.querySelector<T>(s);
    const caption = q<HTMLElement>("[data-caption]"), took = q<HTMLElement>("[data-took]"), listen = q<HTMLElement>("[data-listen]");
    const timeline = q<HTMLElement>("[data-timeline]"), head = q<HTMLElement>("[data-head]"), mp4 = q<HTMLElement>("[data-mp4]"), level = q<HTMLElement>("[data-level]");
    const rows = [...root.querySelectorAll<HTMLElement>("[data-step]")];
    const bars = [...root.querySelectorAll<HTMLElement>("[data-step-bar]")];
    const now = q<HTMLElement>("[data-now]"), nowJob = q<HTMLElement>("[data-now-job]"), nowDetail = q<HTMLElement>("[data-now-detail]");
    let p1 = 0, p2 = 0, lastStep = -1;
    let triggers: ScrollTrigger[] = [];

    /** The flying figure for each helper: the hero's on a wide screen, the dock's own copy otherwise. */
    const actors = () => CHARACTER_IDS.map((id) => {
      const slot = q<HTMLElement>(`[data-slot="dock-${id}"]`);
      const hero = document.querySelector<HTMLElement>(`[data-actor="${id}"]`);
      const flying = wide.matches && hero;
      return { id, slot, spot: q<HTMLElement>(`[data-spot="${id}"]`), home: flying ? hero : slot, fig: (flying ? hero : slot)?.querySelector<HTMLElement>(".char") ?? null, copy: slot?.querySelector<HTMLElement>(".char") ?? null };
    });
    let cast = actors();

    const fly = () => {
      const { i, t: k } = stepAt(p2, CHARACTER_IDS.length);
      cast.forEach((a, n) => {
        if (!a.fig) return;
        const home = box(a.home), slot = box(a.slot), spot = box(a.spot);
        if (!home || !slot || !spot) return;
        const isWide = a.home !== a.slot;
        // Before the stage pins, only the hero's characters move: from where they stand into the dock.
        if (p2 <= 0) {
          a.fig.style.transform = isWide && p1 > 0 ? poseTransform(pose(home, home, slot, span(p1, n * 0.06, 0.7 + n * 0.06), 120, -8)) : "";
          return;
        }
        if (n !== i || reduced.matches) {
          a.fig.style.transform = isWide ? poseTransform(pose(home, slot, slot, 1)) : "";
          return;
        }
        // Its step: out to the spot, the job, back to the dock.
        const out = span(k, 0, 0.16), back = span(k, 0.86, 1);
        let at = spot;
        const job = span(k, 0.18, 0.84);
        if (a.id === "marker") at = shift(spot, Math.sin(job * Math.PI * 3) * spot.w * 0.5 + (job - 0.5) * spot.w * 1.2, Math.cos(job * Math.PI * 6) * spot.h * 0.08);
        if (a.id === "eraser") at = shift(spot, Math.sin(span(k, 0.3, 0.78) * Math.PI * 6) * spot.w * 0.55, 0);
        const p = back > 0 ? pose(home, at, slot, back, 60, -6) : pose(home, slot, at, out, 70, 8);
        a.fig.style.transform = poseTransform(p);
      });
    };

    const play = () => {
      const steps = CHARACTER_IDS.length;
      const all = reduced.matches;
      const { i, t: k } = all ? { i: steps - 1, t: 1 } : stepAt(p2, steps);
      const done = (n: number) => all || i > n;
      // The step list.
      rows.forEach((r, n) => r.toggleAttribute("data-on", all || n === i));
      bars.forEach((b, n) => { b.style.transform = `scaleX(${(all || n < i ? 1 : n === i ? clamp01(k) : 0).toFixed(3)})`; });
      rows.forEach((r, n) => r.toggleAttribute("data-done", all || n < i));
      if (now) now.textContent = `${String(i + 1).padStart(2, "0")} / ${String(steps).padStart(2, "0")}`;
      if (nowJob) nowJob.textContent = t.steps[i]!.job;
      if (nowDetail) nowDetail.textContent = t.steps[i]!.detail;
      // The caption types what was said in this step.
      if (caption) caption.textContent = all ? t.steps[steps - 1]!.said : typed(t.steps[i]!.said, span(k, 0.02, 0.4));
      // Drawings: the title with the first step, rain with the second, the sun ringed with the third.
      heading.current?.(done(0) ? 1 : i === 0 ? span(k, 0.35, 0.85) : 0);
      rain.current?.(done(1) ? 1 : i === 1 ? span(k, 0.18, 0.84) : 0);
      point.current?.(done(2) ? 1 : i === 2 ? span(k, 0.2, 0.8) : 0);
      // The tree goes up wrong, then gets rubbed out.
      const treeShown = i === 3 && !all ? span(k, 0, 0.2) * (1 - span(k, 0.32, 0.78)) : 0;
      tree.current?.(treeShown);
      if (took) took.toggleAttribute("data-on", all || (i === 3 && k > 0.8) || i > 3);
      // The recording.
      const rec = all ? 1 : i === 4 ? span(k, 0.12, 0.9) : 0;
      timeline?.toggleAttribute("data-on", all || i === 4);
      listen?.toggleAttribute("data-off", all || i === 4);
      level?.toggleAttribute("data-quiet", all || i === 4);
      if (head) head.style.left = `${(rec * 100).toFixed(2)}%`;
      mp4?.toggleAttribute("data-on", all || (i === 4 && k > 0.9));
      // A helper does its little flourish as its turn starts (forward only).
      if (!all && p2 > 0 && i !== lastStep) {
        if (i > lastStep) { const a = cast[i]; const el = a?.fig?.closest<HTMLElement>(".char"); if (el) act(el); }
        lastStep = i;
      }
    };

    const render = () => { fly(); play(); };
    const setMode = () => {
      html.classList.toggle("fly-on", wide.matches);
      for (const a of cast) if (a.fig) a.fig.style.transform = "";
      cast = actors();
      ScrollTrigger.refresh();
      render();
    };

    triggers = [
      ScrollTrigger.create({ trigger: root, start: "top bottom", end: "top top", onUpdate: (s) => { p1 = s.progress; fly(); }, onRefresh: (s) => { p1 = s.progress; fly(); } }),
      ScrollTrigger.create({ trigger: root, start: "top top", end: "bottom bottom", onUpdate: (s) => { p2 = s.progress; render(); }, onRefresh: (s) => { p2 = s.progress; render(); } }),
    ];
    // A step picked in the list scrolls to the middle of that step.
    const onPick = (e: Event) => {
      const n = Number((e.currentTarget as HTMLElement).dataset.step);
      const s = triggers[1];
      if (!s || Number.isNaN(n)) return;
      const y = s.start + (s.end - s.start) * ((n + 0.55) / CHARACTER_IDS.length);
      const lenis = smooth();
      if (lenis) lenis.scrollTo(y, { duration: 1.2 }); else window.scrollTo({ top: y, behavior: reduced.matches ? "auto" : "smooth" });
    };
    rows.forEach((r) => r.addEventListener("click", onPick));
    const onReady = () => play();
    root.addEventListener("ink-ready", onReady);
    wide.addEventListener("change", setMode);
    reduced.addEventListener("change", setMode);
    setMode();
    return () => {
      triggers.forEach((s) => s.kill());
      rows.forEach((r) => r.removeEventListener("click", onPick));
      root.removeEventListener("ink-ready", onReady);
      wide.removeEventListener("change", setMode);
      reduced.removeEventListener("change", setMode);
      html.classList.remove("fly-on");
      for (const a of cast) if (a.fig) a.fig.style.transform = "";
    };
  }, []);

  return (
    <section id="how" ref={section} aria-labelledby="how-title" className="relative z-10 motion-safe:h-[420vh] motion-safe:lg:h-[520vh]">
      <div className="mx-auto flex max-w-[1280px] flex-col gap-6 px-4 pb-24 pt-28 sm:px-6 motion-safe:sticky motion-safe:top-0 motion-safe:h-svh motion-safe:justify-center motion-safe:pb-6 motion-safe:pt-[88px] lg:flex-row lg:items-center lg:gap-14">
        <div ref={head} className="shrink-0 lg:w-[340px]">
          <p className="s-eyebrow"><Chars text={t.eyebrow} /></p>
          <RiseHeading id="how-title" label={t.label} className="s-display mt-3 text-[clamp(38px,4.6vw,68px)] text-s-ink">
            <span className="block"><Words text={t.title[0]} /></span>
            <span className="block"><Words text={t.title[1]} className="s-serif text-s-indigo" /></span>
          </RiseHeading>
          {/* Cast call: each step is its helper. The one at work stands up in a card with what was said and its job;
              the ones done sit back with a chalk tick; the ones to come wait, faded. */}
          <ol className="mt-7 hidden flex-col gap-1.5 lg:flex">
            {t.steps.map((s, n) => (
              <li key={s.id} data-rise-word>
                <button type="button" data-step={n} className="cast-row">
                  <span className="cast-seat" aria-hidden="true">
                    <Character id={s.id as CharacterId} copy interactive={false} />
                    <svg className="cast-tick" viewBox="0 0 20 20"><circle cx="10" cy="10" r="9" /><path d="M5.6 10.4 8.7 13.3 14.6 6.9" pathLength="1" /></svg>
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="cast-job block">{s.job}</span>
                    <span className="cast-more">
                      <span className="min-h-0 overflow-hidden">
                        <span className="cast-said">“{s.said}”</span>
                        <span className="block text-[14px] leading-[1.45] text-s-muted">{s.detail}</span>
                      </span>
                    </span>
                  </span>
                  <span className="cast-prog" aria-hidden="true"><i data-step-bar /></span>
                </button>
              </li>
            ))}
          </ol>
        </div>
        <div className="min-w-0 flex-1">
          <Board sizes={sizes} refs={{ heading, rain, point, tree }} />
          <p className="mt-4 flex items-baseline gap-3 lg:hidden" aria-hidden="true">
            <span data-now className="text-[13px] font-medium tabular-nums text-s-muted">01 / 05</span>
            <span className="text-[16px] font-semibold text-s-ink" data-now-job>{t.steps[0].job}</span>
            <span className="min-w-0 truncate text-[14px] text-s-muted" data-now-detail>{t.steps[0].detail}</span>
          </p>
        </div>
      </div>
    </section>
  );
}
