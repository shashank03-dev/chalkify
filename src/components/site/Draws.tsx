"use client";
// What it draws: a bento planned with the stageshow rules (references/bento.md). Seven tiles, one picture, and every
// tile alive while it is on screen:
//
//   Tile        Span   Kind        The one thing                                  Moves
//   Pictures    2 x 1  Hero UI     the board drawing what was just said            redraws on a loop: lesson, meeting, showcase
//   Audience    1 x 1  Component   lines you drag to the board or leave off        drag, drop, the board decides
//   Correct     1 x 1  Drawing     a wrong formula fixed in red pen                drawn on
//   Binned      1 x 1  Object      a deck of slides, crumpled into the bin         one slide after another, on a loop
//   Deck        1 x 1  Object      your files becoming a lesson plan               the pile turns over, paper by paper
//   Brand       2 x 1  Collection  the brand's colours beside its opening          swatches drop in, drawn on
//   Take        1 x 1  Drawing     the same idea drawn a second way                drawn on
//
// Loops run only while their tile is on screen; reduced motion shows each tile at rest. Beats run 110ms apart.
import { gsap } from "gsap";
import { BookOpen, Check, FileText, Globe, GripVertical, MonitorPlay, Presentation, RotateCcw, Users } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { en } from "@/i18n/en";
import { pose, settle, turnOver, type Lane } from "@/site/bento";
import { typed } from "@/site/story";
import { Stage, Window } from "@/vendor/stageshow";
import { InkDrawing } from "./InkDrawing";
import { Chars, RiseHeading, useRise, Words } from "./Rise";

const t = en.site.draws;
type Size = { w: number; h: number };
export type DrawSizes = Record<"lesson" | "meeting" | "demo" | "correct" | "take" | "brand", Size>;
const STEP = 110;

/** True once the element is well inside the viewport (and stays true). Watches `given` when passed, else its own ref. */
function useSeen<T extends Element>(delay = 0, given?: RefObject<T | null>) {
  const own = useRef<T>(null);
  const ref = given ?? own;
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    let timer = 0;
    const io = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return;
      io.disconnect();
      timer = window.setTimeout(() => setSeen(true), delay);
    }, { rootMargin: "0px 0px -15% 0px", threshold: 0.25 });
    io.observe(el);
    return () => { io.disconnect(); clearTimeout(timer); };
  }, [seen, delay, ref]);
  return [ref, seen] as const;
}

/** True while the element is on screen (for loops that should rest when it isn't). */
function useOnScreen<T extends Element>(ref: RefObject<T | null>) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setOn(!!e?.isIntersecting), { threshold: 0.2 });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  return on;
}
const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The picture slot's width, so a stage draws 1:1 and the tile owns the crop. Measures `given` when passed. */
function useWidth<T extends HTMLElement>(initial = 600, given?: RefObject<T | null>) {
  const own = useRef<T>(null);
  const ref = given ?? own;
  const [w, setW] = useState(initial);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(1, Math.round(el.getBoundingClientRect().width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return [ref, w] as const;
}

function Tile({ area, title, text, dark, children, head }: { area: string; title: string; text?: string; dark?: boolean; children: ReactNode; head?: ReactNode }) {
  return (
    <article data-dark={dark || undefined} className={`bento-tile bento-${area} ${dark ? "bento-dark" : ""}`}>
      <div className="relative z-[1] flex flex-col gap-4 px-6 pt-6 sm:px-7 min-[720px]:flex-row min-[720px]:items-start min-[720px]:justify-between">
        <h3 className="max-w-[24em] text-[18px] leading-[1.4] tracking-[-0.012em] text-s-muted">
          <b className="font-semibold text-s-ink">{title}</b> {text}
        </h3>
        {head}
      </div>
      {children}
    </article>
  );
}

type Example = "lesson" | "meeting" | "demo";
const EXAMPLES: Example[] = ["lesson", "meeting", "demo"];

/** Lesson, meeting or showcase: a switch whose ink thumb slides to the pick (arrow keys move it too, wrapping). */
function Kind({ kind, onPick }: { kind: Example; onPick: (k: Example) => void }) {
  const opts = [{ k: "lesson" as const, label: t.lesson, Icon: BookOpen }, { k: "meeting" as const, label: t.meeting, Icon: Users }, { k: "demo" as const, label: t.demo, Icon: MonitorPlay }];
  const at = EXAMPLES.indexOf(kind);
  const onKey = (e: KeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = EXAMPLES[(at + step + EXAMPLES.length) % EXAMPLES.length]!;
    onPick(next);
    (e.currentTarget.querySelector(`[data-k="${next}"]`) as HTMLElement | null)?.focus();
  };
  return (
    <div role="radiogroup" aria-label={t.kind} onKeyDown={onKey} data-kind={kind} style={{ "--n": EXAMPLES.length, "--i": at } as React.CSSProperties} className="bento-switch">
      <span className="bento-thumb" aria-hidden="true" />
      {opts.map(({ k, label, Icon }) => (
        <button key={k} type="button" role="radio" data-k={k} aria-checked={kind === k} tabIndex={kind === k ? 0 : -1} onClick={() => onPick(k)} className="bento-opt">
          <Icon aria-hidden className="size-4" strokeWidth={1.9} />
          {label}
        </button>
      ))}
    </div>
  );
}

/** What was just said, typed in like the live caption, with the mic listening. */
function Said({ text }: { text: string }) {
  const [k, setK] = useState(() => (still() ? 1 : 0));
  const shown = typed(text, k);
  useEffect(() => {
    if (still()) return;
    let raf = 0;
    const t0 = performance.now();
    const step = (now: number) => {
      const v = Math.min(1, (now - t0) / 900);
      setK(v);
      if (v < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [text]);
  return (
    <div className="bento-said" aria-hidden="true">
      <span className="level flex h-3.5 items-center gap-[2px]">
        {[0.5, 1, 0.7, 0.9, 0.4].map((h, i) => <i key={i} className="w-[2.5px] rounded-full bg-s-indigo" style={{ height: `${h * 100}%` }} />)}
      </span>
      <span>“{shown}<i className="bento-caret" />”</span>
    </div>
  );
}

const LOOP_MS = 9000;

function Pictures({ sizes }: { sizes: DrawSizes }) {
  const slot = useRef<HTMLDivElement>(null);
  const [, seen] = useSeen(0, slot);
  const on = useOnScreen(slot);
  const [, width] = useWidth(760, slot);
  const [kind, setKind] = useState<Example>("lesson");
  const [take, setTake] = useState(0);
  const [held, setHeld] = useState(0);
  const pick = (k: Example) => { setHeld(performance.now()); if (k !== kind) { setKind(k); setTake((n) => n + 1); } };
  // Live: while on screen, the board says the other one and draws it again. A pick holds the loop for a while.
  useEffect(() => {
    if (!on || !seen || still()) return;
    const id = window.setTimeout(() => {
      if (performance.now() - held < 20_000) { setHeld((h) => h - 1); return; }
      setKind((k) => EXAMPLES[(EXAMPLES.indexOf(k) + 1) % EXAMPLES.length]!);
      setTake((n) => n + 1);
    }, LOOP_MS);
    return () => clearTimeout(id);
  }, [on, seen, take, held]);
  const narrow = width < 560;
  return (
    <Tile area="hero" title={t.tiles.pictures.title} text={t.tiles.pictures.text} head={<Kind kind={kind} onPick={pick} />}>
      <div ref={slot} className="bento-picture">
        <Stage width={width} height={narrow ? 300 : 330} className="bento-stage">
          {() => (
            <Window url={<span className="text-[12px] text-[#6b6b72]">chalkify.app/board</span>} urlShape="pill" className="bento-window" body={{ className: "board-paper" }}>
              <div className="flex h-full items-center justify-center px-8 pb-24 pt-4 text-[#1c1d22]">
                <InkDrawing key={`${kind}-${take}`} name={kind} {...sizes[kind]} mode="play" play={seen} className="max-h-[220px] w-full max-w-[440px]" />
              </div>
              {seen && <Said key={`${kind}-${take}`} text={t.said[kind]} />}
            </Window>
          )}
        </Stage>
      </div>
    </Tile>
  );
}

const S = t.sort;
type Placed = Record<number, Lane | null>;
const BELONGS = (i: number): Lane => (t.lines[i]!.drawn ? "draw" : "skip");
const NOBODY: Placed = Object.fromEntries(t.lines.map((_, i) => [i, null]));

/**
 * Who it's talking to, as a game: drag each line onto the board or leave it off (or tap it). The board decides; a
 * line dropped in the wrong lane slides over to the right one and the tile says why. Cards move between lanes by FLIP:
 * measured before and after, then eased from where they were (including from under the pointer).
 */
function Audience() {
  const [placed, setPlaced] = useState<Placed>(NOBODY);
  const [note, setNote] = useState("");
  const [ref, seen] = useSeen<HTMLDivElement>(STEP);
  const cards = useRef(new Map<number, HTMLElement>());
  const lanes = useRef(new Map<Lane, HTMLElement>());
  const before = useRef<Map<number, DOMRect> | null>(null);
  const drag = useRef<{ i: number; id: number; x: number; y: number; moved: boolean; over: Lane | null } | null>(null);
  const swallowClick = useRef(false);

  const measure = () => new Map([...cards.current].map(([i, el]) => [i, el.getBoundingClientRect()]));
  const place = useCallback((next: Placed, why = "") => { before.current = measure(); setPlaced(next); setNote(why); }, []);

  // FLIP: every card that moved eases from its old box to its new one.
  useLayoutEffect(() => {
    const old = before.current;
    before.current = null;
    if (!old) return;
    for (const [i, el] of cards.current) {
      const a = old.get(i);
      if (!a) continue;
      gsap.killTweensOf(el);
      gsap.set(el, { clearProps: "transform" });
      const b = el.getBoundingClientRect();
      const dx = a.left - b.left, dy = a.top - b.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
      if (still()) continue;
      gsap.fromTo(el, { x: dx, y: dy, rotate: drag.current?.i === i ? 0 : 0, scale: 1 }, { x: 0, y: 0, duration: 0.7, ease: "back.out(1.35)", clearProps: "transform" });
    }
  }, [placed]);

  const laneAt = (x: number, y: number): Lane | null => {
    for (const [k, el] of lanes.current) {
      const r = el.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return k;
    }
    return null;
  };
  const showOver = (lane: Lane | null) => { for (const [k, el] of lanes.current) el.toggleAttribute("data-over", k === lane); };

  const onDown = (i: number) => (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    drag.current = { i, id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, over: null };
    // Held from the start, so a quick flick that leaves the card at once still drags it. Touch keeps scrolling.
    if (e.pointerType !== "touch") e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onMove = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (!d.moved) {
      if (Math.hypot(dx, dy) < 5) return;
      d.moved = true;
      if (!e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.setPointerCapture(e.pointerId);
      e.currentTarget.setAttribute("data-drag", "");
    }
    const tilt = Math.max(-6, Math.min(6, dx / 30));
    gsap.set(e.currentTarget, { x: dx, y: dy, rotate: tilt, scale: 1.04 });
    d.over = laneAt(e.clientX, e.clientY);
    showOver(d.over);
  };
  const onUp = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    const el = e.currentTarget;
    el.removeAttribute("data-drag");
    showOver(null);
    if (!d.moved) return;
    // The click a drag may end in is not a tap. Browsers differ on whether it comes, so the flag only lives this tick.
    swallowClick.current = true;
    window.setTimeout(() => { swallowClick.current = false; }, 0);
    const { lane, moved } = settle(d.over, BELONGS(d.i));
    if (lane === null || lane === placed[d.i]) {
      gsap.to(el, { x: 0, y: 0, rotate: 0, scale: 1, duration: 0.6, ease: "back.out(1.6)", clearProps: "transform" });
      return;
    }
    gsap.set(el, { rotate: 0, scale: 1 });
    place({ ...placed, [d.i]: lane }, moved ? (lane === "draw" ? S.toDraw : S.toSkip) : S.placed[lane]);
  };
  const onClick = (i: number) => () => {
    if (swallowClick.current) { swallowClick.current = false; return; }
    const lane = placed[i] ? null : BELONGS(i);
    place({ ...placed, [i]: lane }, lane ? S.placed[lane] : "");
  };

  const card = (i: number) => {
    const l = t.lines[i]!, lane = placed[i];
    return (
      <li key={l.said}>
        <button
          type="button"
          ref={(el) => { if (el) cards.current.set(i, el); else cards.current.delete(i); }}
          data-lane={lane ?? undefined}
          data-hint={seen && i === 0 && Object.values(placed).every((v) => v === null) ? "" : undefined}
          onPointerDown={onDown(i)}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
          onClick={onClick(i)}
          className="bento-line"
        >
          <GripVertical aria-hidden className="bento-grip size-3.5" strokeWidth={2} />
          <span className="relative min-w-0 flex-1 truncate text-left">
            “{l.said}”
            <i className="bento-strike" aria-hidden="true" />
          </span>
          <span className="bento-tag">{l.tag}</span>
        </button>
      </li>
    );
  };
  const heard = t.lines.map((_, i) => i).filter((i) => placed[i] === null);
  const lane = (k: Lane) => (
    <div ref={(el) => { if (el) lanes.current.set(k, el); else lanes.current.delete(k); }} data-k={k} className="bento-lane">
      <p className="bento-lane-name">{k === "draw" ? S.draw : S.skip}</p>
      <ul className="flex flex-col gap-1.5">{t.lines.map((_, i) => i).filter((i) => placed[i] === k).map(card)}</ul>
    </div>
  );

  return (
    <Tile area="aud" title={t.tiles.audience.title} text={t.tiles.audience.text}>
      <div ref={ref} className="mt-auto flex flex-1 flex-col justify-end gap-2.5 px-6 pb-6 pt-4 sm:px-7">
        <div className="flex items-center justify-between gap-3">
          <p className="flex items-center gap-2 text-[12.5px] font-medium text-s-muted">
            <span className="level flex h-3.5 items-center gap-[2px]" aria-hidden="true">
              {[0.5, 1, 0.7, 0.9, 0.4].map((h, i) => <i key={i} className="w-[2.5px] rounded-full bg-s-indigo" style={{ height: `${h * 100}%` }} />)}
            </span>
            {heard.length ? S.heard : S.done}
          </p>
          {!heard.length && (
            <button type="button" onClick={() => place(NOBODY)} className="bento-again"><RotateCcw aria-hidden className="size-3.5" strokeWidth={2.2} />{S.again}</button>
          )}
        </div>
        <ul className="flex flex-col gap-1.5" aria-label={S.heard}>{heard.map(card)}</ul>
        <div className="grid gap-2">{lane("draw")}{lane("skip")}</div>
        <p className="min-h-[1.4em] text-[12.5px] text-s-muted" aria-live="polite">{note || (heard.length ? S.hint : "")}</p>
      </div>
    </Tile>
  );
}

function Drawn({ area, name, size, title, text, className, delay }: { area: string; name: keyof DrawSizes; size: Size; title: string; text: string; className: string; delay: number }) {
  const [ref, seen] = useSeen<HTMLDivElement>(delay);
  return (
    <Tile area={area} title={title} text={text}>
      <div ref={ref} className="mt-auto flex flex-1 items-center justify-center px-7 pb-8 pt-4 text-[#1c1d22]">
        <InkDrawing name={name} {...size} mode="play" play={seen} className={className} />
      </div>
    </Tile>
  );
}

/** No slides: a small deck, crumpled up and thrown in the bin one slide after another, on a loop while on screen. */
function Binned() {
  const box = useRef<HTMLDivElement>(null);
  const on = useOnScreen(box);
  const tl = useRef<gsap.core.Timeline | null>(null);

  useEffect(() => {
    const root = box.current;
    if (!root || still()) return;
    const slides = [...root.querySelectorAll<HTMLElement>("[data-bin-slide]")].reverse(); // the top one goes first
    const bin = root.querySelector<HTMLElement>("[data-bin]"), mouth = root.querySelector<HTMLElement>("[data-bin-mouth]");
    if (!bin || !mouth) return;
    const build = () => {
      tl.current?.kill();
      gsap.set(slides, { clearProps: "all" });
      const m = mouth.getBoundingClientRect();
      const t1 = gsap.timeline({ repeat: -1, repeatDelay: 0.4, paused: true });
      slides.forEach((el, n) => {
        const r = el.getBoundingClientRect();
        const dx = m.left + m.width / 2 - (r.left + r.width / 2), dy = m.top + m.height * 0.35 - (r.top + r.height / 2);
        const ball = el.querySelector("[data-ball]"), face = el.querySelector("[data-face]");
        const at = n * 1.35 + 0.5;
        t1.to(el, { y: -14, rotate: -6, duration: 0.3, ease: "power2.out" }, at)
          .to(el, { scale: 0.34, borderRadius: "50%", rotate: 160, duration: 0.42, ease: "power3.inOut" }, at + 0.3)
          .to(face, { opacity: 0, duration: 0.2 }, at + 0.34)
          .to(ball, { opacity: 1, duration: 0.2 }, at + 0.38)
          .to(el, { x: dx, duration: 0.62, ease: "none" }, at + 0.74)
          .to(el, { keyframes: { y: [-14, dy - 70, dy], easeEach: "sine.inOut" }, rotate: 420, duration: 0.62, ease: "none" }, at + 0.74)
          .to(el, { opacity: 0, duration: 0.08 }, at + 1.32)
          .fromTo(bin, { rotate: 0, y: 0 }, { keyframes: [{ rotate: -5, y: 2, duration: 0.09 }, { rotate: 3, y: 0, duration: 0.12 }, { rotate: 0, duration: 0.2 }], ease: "power2.out" }, at + 1.32);
      });
      // The deck comes back, the slides dealt in again.
      t1.set(slides, { clearProps: "transform,borderRadius" }, ">+0.9")
        .set(slides.map((s) => s.querySelector("[data-ball]")), { opacity: 0 }, "<")
        .set(slides.map((s) => s.querySelector("[data-face]")), { opacity: 1 }, "<")
        .fromTo([...slides].reverse(), { opacity: 0, y: 30, rotate: 8 }, { opacity: 1, y: 0, rotate: 0, duration: 0.5, stagger: 0.12, ease: "back.out(1.6)" }, "<");
      tl.current = t1;
    };
    build();
    const ro = new ResizeObserver(() => { const was = tl.current?.isActive(); build(); if (was) tl.current?.play(); });
    ro.observe(root);
    return () => { ro.disconnect(); tl.current?.kill(); tl.current = null; gsap.set(slides, { clearProps: "all" }); };
  }, []);

  useEffect(() => { if (on) tl.current?.play(); else tl.current?.pause(); }, [on]);

  return (
    <Tile area="stat" dark title={t.binned.title} text={t.binned.text}>
      <div ref={box} aria-hidden="true" className="bento-bin relative mt-auto h-[190px]">
        <div className="absolute bottom-7 left-7 h-[84px] w-[132px]">
          {[0, 1, 2].map((n) => (
            <div key={n} data-bin-slide className="bento-binslide" style={{ rotate: `${[-5, 3, -1][n]}deg`, translate: `${n * 6}px ${-n * 7}px` }}>
              <span data-face className="block">
                <span className="block h-[5px] w-[46%] rounded-full bg-[#1f2937]" />
                <span className="mt-[5px] block h-[2px] w-[26%] rounded-full bg-[#2f6fd0]" />
                <span className="mt-[8px] block h-[3px] w-[62%] rounded-full bg-[#d1d5db]" />
                <span className="mt-[4px] block h-[3px] w-[50%] rounded-full bg-[#d1d5db]" />
                <span className="mt-[4px] block h-[3px] w-[56%] rounded-full bg-[#d1d5db]" />
              </span>
              <span data-ball className="bento-ball" />
            </div>
          ))}
        </div>
        <div data-bin className="absolute bottom-6 right-8 w-[92px]">
          <span data-bin-mouth className="absolute inset-x-2 top-0 h-6" />
          <svg viewBox="0 0 92 104" className="block w-full" fill="none" stroke="currentColor">
            <path d="M8 16 L16 100 H76 L84 16" strokeWidth="2.4" strokeLinejoin="round" className="text-[#f6f8fc]" />
            {[26, 38, 50, 62].map((x, i) => <path key={x} d={`M${x} 26 L${x + (i - 1.5) * 1.2} 92`} strokeWidth="1.6" className="text-[#f6f8fc]/40" />)}
            <ellipse cx="46" cy="16" rx="40" ry="7" strokeWidth="2.4" className="text-[#f6f8fc]" />
          </svg>
        </div>
      </div>
    </Tile>
  );
}

type Paper = "pptx" | "pdf" | "site" | "plan";
const PILE: Paper[] = ["plan", "pptx", "pdf", "site"];

function PaperFace({ kind }: { kind: Paper }) {
  if (kind === "plan") {
    return (
      <>
        <p className="flex items-center gap-2 text-[13px] font-semibold text-s-ink">
          <Presentation aria-hidden className="size-4 text-s-indigo" strokeWidth={1.9} />
          {t.deckLine}
        </p>
        <ol className="mt-3 flex flex-col gap-2">
          {t.deckPoints.map((p, i) => (
            <li key={p} className="bento-point" style={{ "--i": i } as React.CSSProperties}>
              <span className="grid size-4 place-items-center rounded-full bg-s-indigo text-white"><Check aria-hidden className="size-2.5" strokeWidth={3} /></span>
              {p}
            </li>
          ))}
        </ol>
      </>
    );
  }
  const i = kind === "pptx" ? 0 : kind === "pdf" ? 1 : 2;
  const Icon = [Presentation, FileText, Globe][i]!;
  const tint = ["#d24726", "#c8312f", "#3b3fd8"][i];
  return (
    <>
      <p className="flex items-center gap-2 text-[12.5px] font-medium text-s-ink-2">
        <Icon aria-hidden className="size-4" style={{ color: tint }} strokeWidth={1.9} />
        {t.deckFiles[i]}
      </p>
      <span className="mt-3 block h-[54px] rounded-[8px]" style={{ background: `linear-gradient(135deg, ${tint}1f, ${tint}0a)` }} />
      <span className="mt-3 block h-1.5 w-[70%] rounded-full bg-[rgb(20_19_16/0.08)]" />
      <span className="mt-2 block h-1.5 w-[52%] rounded-full bg-[rgb(20_19_16/0.08)]" />
    </>
  );
}

/** Starts from your deck: your files and the plan made from them, in a pile that turns over paper by paper. */
function Deck() {
  const [ref, seen] = useSeen<HTMLDivElement>(STEP * 4);
  const on = useOnScreen(ref);
  const [pile, setPile] = useState<Paper[]>(PILE);
  const els = useRef(new Map<Paper, HTMLElement>());

  // Lay the papers where their place says; the front one, when it leaves, lifts off and tucks in at the back.
  useLayoutEffect(() => {
    pile.forEach((k, place) => {
      const el = els.current.get(k);
      if (!el) return;
      const p = pose(place);
      el.style.zIndex = String(p.z);
      gsap.to(el, { x: p.x, y: p.y, rotate: p.rotate, scale: p.scale, duration: still() ? 0 : 0.7, ease: "back.out(1.3)", overwrite: "auto" });
    });
  }, [pile]);

  const now = useRef(pile);
  useEffect(() => { now.current = pile; }, [pile]);
  useEffect(() => {
    if (!on || !seen || still()) return;
    let tuck = 0;
    const id = window.setInterval(() => {
      const front = els.current.get(now.current[0]!);
      if (front) gsap.timeline().to(front, { x: 150, y: -70, rotate: 16, duration: 0.38, ease: "power2.in" }).set(front, { zIndex: 0 });
      tuck = window.setTimeout(() => setPile((p) => turnOver(p)), 400);
    }, 2600);
    return () => { clearInterval(id); clearTimeout(tuck); };
  }, [on, seen]);

  return (
    <Tile area="deck" title={t.tiles.deck.title} text={t.tiles.deck.text}>
      <div ref={ref} data-in={seen ? "" : undefined} aria-hidden="true" className="bento-deck relative mt-auto h-[214px]">
        {PILE.map((k) => (
          <div key={k} ref={(el) => { if (el) els.current.set(k, el); else els.current.delete(k); }} data-front={pile[0] === k ? "" : undefined} className={`bento-paper ${k === "plan" ? "bento-plan" : ""}`}>
            <PaperFace kind={k} />
          </div>
        ))}
      </div>
    </Tile>
  );
}

function Brand({ size }: { size: Size }) {
  const [ref, seen] = useSeen<HTMLDivElement>(STEP * 5);
  return (
    <Tile area="brand" title={t.tiles.brand.title} text={t.tiles.brand.text}>
      <div ref={ref} data-in={seen ? "" : undefined} className="mt-auto flex flex-1 flex-col items-center justify-end gap-6 px-7 pb-8 pt-2 text-[#1c1d22] sm:flex-row sm:items-end sm:justify-between">
        <ul className="flex gap-2.5 sm:pb-2" aria-label="Brand colours">
          {t.swatches.map((c, i) => (
            <li key={c} className="bento-swatch" style={{ "--i": i, background: c } as React.CSSProperties}>
              <span className="sr-only">{c}</span>
            </li>
          ))}
        </ul>
        <InkDrawing name="brand" {...size} mode="play" play={seen} className="w-full max-w-[340px]" />
      </div>
    </Tile>
  );
}

export function Draws({ sizes }: { sizes: DrawSizes }) {
  const head = useRef<HTMLDivElement>(null);
  useRise(head);
  return (
    <section id="draws" aria-labelledby="draws-title" className="relative z-10 px-4 pb-28 pt-24 sm:px-6 sm:pb-36 sm:pt-32">
      <div className="mx-auto max-w-[1200px]">
        <div ref={head}>
          <p className="s-eyebrow"><Chars text={t.eyebrow} /></p>
          <RiseHeading id="draws-title" label={t.label} className="s-display mt-3 text-[clamp(44px,7vw,104px)] text-s-ink">
            <Words text={t.title[0]} /> <Words text={t.title[1]} className="s-serif text-s-indigo" />
          </RiseHeading>
        </div>
        <div className="bento-grid mt-12">
          <Pictures sizes={sizes} />
          <Audience />
          <Drawn area="fix" name="correct" size={sizes.correct} title={t.tiles.correct.title} text={t.tiles.correct.text} className="w-full max-w-[300px]" delay={STEP * 2} />
          <Binned />
          <Deck />
          <Brand size={sizes.brand} />
          <Drawn area="take" name="take" size={sizes.take} title={t.tiles.take.title} text={t.tiles.take.text} className="w-full max-w-[290px]" delay={STEP * 6} />
        </div>
      </div>
    </section>
  );
}
