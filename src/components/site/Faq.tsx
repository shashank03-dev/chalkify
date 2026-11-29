"use client";
// Questions. A closed question sits pressed into the page; opening one lifts it into a raised card, its colour
// flooding out from the plus as a circle (and drawing back into it on close), so the change has a direction and a
// depth rather than a fade. The answer springs open with a small bounce past its height (stiffness 190, damping 18),
// its words pop up one after another, the plus turns into a minus, and the helper who knows the answer peeks up. One open at a time. Closed answers stay findable: hidden="until-found" opens one when
// find-in-page lands in it. Reduced motion: answers open and close at once.
import { Fragment, useCallback, useEffect, useId, useRef, useState } from "react";
import { en } from "@/i18n/en";
import type { CharacterId } from "@/site/cast";
import { BOUNCE, settled, stepSpring, type SpringState } from "@/site/spring";
import { Character } from "./Character";
import { Chars, RiseHeading, useRise, Words } from "./Rise";
import { wordTokens } from "@/site/chalk";

const t = en.site.faq;

/** A closed answer is out of the tab order and the accessibility tree, but find-in-page can still reach it. */
const hide = (el: HTMLElement | null, on: boolean) => { if (on) el?.setAttribute("hidden", "until-found"); else el?.removeAttribute("hidden"); };

function Answer({ open, id, labelledBy, children, onFound }: { open: boolean; id: string; labelledBy: string; children: React.ReactNode; onFound: () => void }) {
  const outer = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null);
  const s = useRef<SpringState>({ x: open ? -1 : 0, v: 0 }), frame = useRef(0), last = useRef(0), first = useRef(true);

  const run = useCallback(() => {
    const el = outer.current, body = inner.current;
    if (!el || !body) return;
    const goal = open ? body.offsetHeight : 0;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    cancelAnimationFrame(frame.current);
    if (first.current || still) {
      first.current = false;
      s.current = { x: goal, v: 0 };
      el.style.height = open ? "auto" : "0px";
      hide(el, !open);
      return;
    }
    if (s.current.x < 0) s.current = { x: el.offsetHeight, v: 0 };
    last.current = 0;
    const tick = (now: number) => {
      const dt = last.current ? (now - last.current) / 1000 : 1 / 60;
      last.current = now;
      s.current = stepSpring(s.current, goal, dt, BOUNCE);
      el.style.height = `${Math.max(0, s.current.x).toFixed(1)}px`;
      if (!settled(s.current, goal)) frame.current = requestAnimationFrame(tick);
      else { s.current = { x: goal, v: 0 }; el.style.height = open ? "auto" : "0px"; hide(el, !open); }
    };
    frame.current = requestAnimationFrame(tick);
  }, [open]);

  useEffect(() => { if (open) hide(outer.current, false); run(); return () => cancelAnimationFrame(frame.current); }, [open, run]);

  // Find-in-page reveals a closed answer: open it for real.
  useEffect(() => {
    const el = outer.current;
    if (!el) return;
    const onMatch = () => onFound();
    el.addEventListener("beforematch", onMatch);
    return () => el.removeEventListener("beforematch", onMatch);
  }, [onFound]);

  return (
    <div
      ref={outer}
      id={id}
      role="region"
      aria-labelledby={labelledBy}
      inert={!open}
      className="overflow-clip"
      style={{ height: open ? undefined : 0 }}
    >
      <div ref={inner} className="flow-root">{children}</div>
    </div>
  );
}

export function Faq() {
  const [open, setOpen] = useState<number | null>(0);
  const base = useId();
  const root = useRef<HTMLDivElement>(null);
  useRise(root);

  return (
    <section id="faq" aria-labelledby="faq-title" className="relative z-10 px-4 pb-32 sm:px-6 sm:pb-40">
      <div ref={root} className="mx-auto grid max-w-[1200px] gap-10 lg:grid-cols-[0.9fr_1.4fr] lg:gap-16">
        <div className="lg:sticky lg:top-28 lg:self-start">
          <p className="s-eyebrow"><Chars text={t.eyebrow} /></p>
          <RiseHeading id="faq-title" label={t.label} className="s-display mt-3 text-[clamp(44px,6vw,92px)] text-s-ink">
            <span className="block"><Words text={t.title[0]} /></span>
            <span className="block"><Words text={t.title[1]} className="s-serif text-s-indigo" /></span>
          </RiseHeading>
        </div>
        <ul className="flex flex-col gap-2.5">
          {t.items.map((item, i) => {
            const on = open === i, id = `${base}-a${i}`, qid = `${base}-q${i}`;
            return (
              <li key={item.q} data-rise-right className="s-qa" data-open={on || undefined}>
                <h3>
                  <button
                    id={qid}
                    type="button"
                    aria-expanded={on}
                    aria-controls={id}
                    onClick={() => setOpen(on ? null : i)}
                    className="flex w-full items-center justify-between gap-6 rounded-[20px] py-5 pl-6 pr-5 text-left text-[18px] font-medium tracking-[-0.012em] text-s-ink"
                  >
                    {item.q}
                    <span className="s-qa-btn">
                      <span className="s-qa-sign" aria-hidden="true"><i /><i /></span>
                    </span>
                  </button>
                </h3>
                <Answer open={on} id={id} labelledBy={qid} onFound={() => setOpen(i)}>
                  <div className="qa-answer flex items-end gap-5 pb-6 pl-6 pr-5">
                    <p className="max-w-[34em] flex-1 text-[16.5px] leading-[1.6] text-s-ink-2">
                      {wordTokens(item.a).map((w, k) => <Fragment key={k}>{w.space && " "}<span className="qa-word" style={{ "--i": k } as React.CSSProperties}>{w.text}</span></Fragment>)}
                    </p>
                    <span className="qa-peek hidden w-[56px] shrink-0 sm:block" aria-hidden="true">
                      <Character id={item.who as CharacterId} copy interactive={false} />
                    </span>
                  </div>
                </Answer>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
