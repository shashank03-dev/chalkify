"use client";
// What it draws: a bento planned with the stageshow rules (references/bento.md). Seven tiles, one picture:
//
//   Tile        Span   Kind        The one thing                                  Moves (once, as the grid comes in)
//   Pictures    2 x 1  Hero UI     the board, in its window, drawing a lesson     the drawing draws on; the switch redraws
//   Audience    1 x 1  Component   three things said, the aside struck out         rows arrive, the strike is drawn
//   Correct     1 x 1  Drawing     a wrong formula fixed in red pen                drawn on
//   Slides      1 x 1  Stat        "0 slides", on the one slate tile               counts down from 48
//   Deck        1 x 1  Object      a pile of paper becoming a lesson plan          the plan's points tick in
//   Brand       2 x 1  Collection  the brand's colours beside its opening          swatches drop in, drawn on
//   Take        1 x 1  Drawing     the same idea drawn a second way                drawn on
//
// One window in the grid (the hero's). Neighbours differ in kind across and down. Copy is page text at the top of
// each tile, run-in; pictures sit under it. Beats run 110ms apart in reading order.
import { BookOpen, Check, FileText, Globe, Presentation, MonitorPlay } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { en } from "@/i18n/en";
import { Count, Stage, Window } from "@/vendor/stageshow";
import { InkDrawing } from "./InkDrawing";
import { W, Weighted } from "./Weighted";

const t = en.site.draws;
type Size = { w: number; h: number };
export type DrawSizes = Record<"lesson" | "demo" | "correct" | "take" | "brand", Size>;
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

/** Lesson or product demo: a two-way switch whose ink thumb slides between them (arrow keys move it too). */
function Kind({ kind, onPick }: { kind: "lesson" | "demo"; onPick: (k: "lesson" | "demo") => void }) {
  const opts = [{ k: "lesson" as const, label: t.lesson, Icon: BookOpen }, { k: "demo" as const, label: t.demo, Icon: MonitorPlay }];
  const onKey = (e: KeyboardEvent) => {
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
    e.preventDefault();
    const next = kind === "lesson" ? "demo" : "lesson";
    onPick(next);
    (e.currentTarget.querySelector(`[data-k="${next}"]`) as HTMLElement | null)?.focus();
  };
  return (
    <div role="radiogroup" aria-label={t.kind} onKeyDown={onKey} data-kind={kind} className="bento-switch">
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

function Pictures({ sizes }: { sizes: DrawSizes }) {
  const slot = useRef<HTMLDivElement>(null);
  const [, seen] = useSeen(0, slot);
  const [, width] = useWidth(760, slot);
  const [kind, setKind] = useState<"lesson" | "demo">("lesson");
  const [take, setTake] = useState(0);
  const pick = (k: "lesson" | "demo") => { if (k !== kind) { setKind(k); setTake((n) => n + 1); } };
  const narrow = width < 560;
  return (
    <Tile area="hero" title={t.tiles.pictures.title} text={t.tiles.pictures.text} head={<Kind kind={kind} onPick={pick} />}>
      <div ref={slot} className="bento-picture">
        <Stage width={width} height={narrow ? 300 : 330} className="bento-stage">
          {() => (
            <Window url={<span className="text-[12px] text-[#6b6b72]">chalkify.app/board</span>} urlShape="pill" className="bento-window" body={{ className: "dot-paper-site" }}>
              <div className="flex h-full items-center justify-center px-8 pb-16 pt-6 text-[#1c1d22]">
                <InkDrawing key={`${kind}-${take}`} name={kind} {...sizes[kind]} mode="play" play={seen} className="max-h-[250px] w-full max-w-[460px]" />
              </div>
            </Window>
          )}
        </Stage>
      </div>
    </Tile>
  );
}

function Audience() {
  const [ref, seen] = useSeen<HTMLUListElement>(STEP);
  return (
    <Tile area="aud" title={t.tiles.audience.title} text={t.tiles.audience.text}>
      <div className="mt-auto flex flex-1 flex-col justify-center px-7 pb-7 pt-5">
        <p className="mb-3 flex items-center gap-2 text-[12.5px] font-medium text-s-muted">
          <span className="level flex h-3.5 items-center gap-[2px]" aria-hidden="true">
            {[0.5, 1, 0.7, 0.9, 0.4].map((h, i) => <i key={i} className="w-[2.5px] rounded-full bg-s-indigo" style={{ height: `${h * 100}%` }} />)}
          </span>
          {en.site.story.listening}
        </p>
        <ul ref={ref} data-in={seen ? "" : undefined} className="flex flex-col gap-2">
          {t.lines.map((l, i) => (
            <li key={l.said} className="bento-line" data-drawn={l.drawn || undefined} style={{ "--i": i } as React.CSSProperties}>
              <span className="relative min-w-0">
                “{l.said}”
                {!l.drawn && <i className="bento-strike" aria-hidden="true" />}
              </span>
              <span className="bento-tag">{l.tag}{!l.drawn && <span className="sr-only">, {t.notDrawn}</span>}</span>
            </li>
          ))}
        </ul>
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

function Slides() {
  const [ref, seen] = useSeen<HTMLDivElement>(STEP * 3);
  return (
    <Tile area="stat" dark title={t.stat.lead} text="">
      <div ref={ref} className="mt-auto px-7 pb-7">
        <p className="flex items-baseline gap-3 whitespace-nowrap leading-[0.8] text-s-chalk">
          {/* The roll is for the eye; a reader gets the number it lands on. */}
          <span className="sr-only">{t.stat.number}</span>
          <span aria-hidden="true" className="s-display text-[clamp(120px,11vw,168px)] font-[800]"><Count value={seen ? 0 : 48} duration={1400} stagger={90} /></span>
          <span className="s-serif text-[clamp(34px,3vw,44px)] italic">{t.stat.unit}</span>
        </p>
        <p className="mt-4 max-w-[17em] text-[16px] leading-[1.45] text-s-chalk-2">{t.stat.label}</p>
      </div>
    </Tile>
  );
}

function Deck() {
  const [ref, seen] = useSeen<HTMLDivElement>(STEP * 4);
  const icons = [Presentation, FileText, Globe];
  return (
    <Tile area="deck" title={t.tiles.deck.title} text={t.tiles.deck.text}>
      <div ref={ref} data-in={seen ? "" : undefined} className="bento-deck relative mt-auto h-[210px]">
        {[-6, 4].map((deg, i) => {
          const Icon = icons[i + 1]!;
          return (
            <div key={deg} className="bento-paper" style={{ rotate: `${deg}deg`, translate: `${i === 0 ? -18 : 16}px ${i === 0 ? 10 : 2}px` }}>
              <Icon aria-hidden className="size-4 text-s-faint" strokeWidth={1.8} />
              <span className="mt-3 block h-1.5 w-[70%] rounded-full bg-[rgb(20_19_16/0.07)]" />
              <span className="mt-2 block h-1.5 w-[52%] rounded-full bg-[rgb(20_19_16/0.07)]" />
            </div>
          );
        })}
        <div className="bento-paper bento-plan" style={{ rotate: "-2deg" }}>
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
        </div>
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
  return (
    <section id="draws" aria-labelledby="draws-title" className="relative z-10 px-4 pb-28 pt-24 sm:px-6 sm:pb-36 sm:pt-32">
      <div className="mx-auto max-w-[1200px]">
        <p className="s-eyebrow">{t.eyebrow}</p>
        <Weighted as="h2" id="draws-title" label={t.label} className="s-display mt-3 text-[clamp(44px,7vw,104px)] text-s-ink">
          <W text={t.title[0]} /> <W text={t.title[1]} kind="serif" className="text-s-indigo" />
        </Weighted>
        <div className="bento-grid mt-12">
          <Pictures sizes={sizes} />
          <Audience />
          <Drawn area="fix" name="correct" size={sizes.correct} title={t.tiles.correct.title} text={t.tiles.correct.text} className="w-full max-w-[300px]" delay={STEP * 2} />
          <Slides />
          <Deck />
          <Brand size={sizes.brand} />
          <Drawn area="take" name="take" size={sizes.take} title={t.tiles.take.title} text={t.tiles.take.text} className="w-full max-w-[290px]" delay={STEP * 6} />
        </div>
      </div>
    </section>
  );
}
