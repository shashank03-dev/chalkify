"use client";
// How a section's head comes in: played when it scrolls into view and played back out the same way when you scroll
// back up past it (whole, timed animations either way: never frozen half-way because the scroll stopped there).
// Until then every piece waits out of sight. In order: the eyebrow is read in letter by letter out of a blur; then the heading's words come in from off the left edge of the screen
// one by one (punctuation is a word of its own; anything else marked data-rise-word, like a step row, flies the same way), leaning into the move and out of a blur, and settle with a long
// ease-out; then the items marked to follow rise in turn, and blocks marked data-rise-right (the questions)
// fly in from off the right edge the same way, one after another. The heading keeps one plain
// label for screen readers; the split words are hidden from them. Reduced motion: everything just sits in place.
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { Fragment, useEffect, useRef, type ElementType, type ReactNode } from "react";
import { wordTokens } from "@/site/chalk";

gsap.registerPlugin(ScrollTrigger);

/** A run of words, each its own box so it can fly. Lines break between words, never inside one. */
export function Words({ text, className = "" }: { text: string; className?: string }) {
  return (
    <span className={className}>
      {wordTokens(text).map((w, i) => (
        <Fragment key={i}>
          {w.space && " "}
          <span data-rise-word className="inline-block whitespace-nowrap will-change-transform">{w.text}</span>
        </Fragment>
      ))}
    </span>
  );
}

/** Letters, for a short label read in out of a blur. Screen readers get the word whole. */
export function Chars({ text }: { text: string }) {
  return (
    <>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {[...text].map((ch, i) => <span key={i} data-rise-char className="inline-block whitespace-pre">{ch}</span>)}
      </span>
    </>
  );
}

/** A heading made of <Words>: one label for readers, the words for the eye. */
export function RiseHeading({ as: Tag = "h2", label, id, className = "", children }: { as?: ElementType; label: string; id?: string; className?: string; children: ReactNode }) {
  return (
    <Tag id={id} className={className}>
      <span className="sr-only">{label}</span>
      <span aria-hidden="true">{children}</span>
    </Tag>
  );
}

/**
 * Plays the head inside `root`. `mode: "scroll"` plays it once when `trigger` (default root) reaches `start` (a
 * ScrollTrigger position); `mode: "load"` plays it now.
 */
export function useRise(root: React.RefObject<HTMLElement | null>, { mode = "scroll", start = "top 78%", trigger }: { mode?: "scroll" | "load"; start?: string; trigger?: () => Element | null } = {}) {
  const opts = useRef({ mode, start, trigger });
  useEffect(() => {
    const el = root.current;
    if (!el || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const { mode, start, trigger } = opts.current;
    const chars = [...el.querySelectorAll<HTMLElement>("[data-rise-char]")];
    const words = [...el.querySelectorAll<HTMLElement>("[data-rise-word]")];
    const items = [...el.querySelectorAll<HTMLElement>("[data-rise-item]")];
    const rights = [...el.querySelectorAll<HTMLElement>("[data-rise-right]")];
    const ctx = gsap.context(() => {
      // The timeline is never handed to ScrollTrigger: a trigger only says play or reverse. ScrollTrigger re-measures
      // the page while you scroll (fonts, drawings loading in) and rewinds the animations it owns to do it, which
      // could strand the first piece of each group hidden. Nothing here is measured, so there is nothing to redo.
      const tl = gsap.timeline({ defaults: { ease: "expo.out" }, paused: true });
      // Every tween names its end state (fromTo, never from): a re-measure while pieces are hidden must not record
      // "hidden" as where they end, or they would never come back.
      if (chars.length) tl.fromTo(chars, { opacity: 0, y: 10, filter: "blur(8px)" }, { opacity: 1, y: 0, filter: "blur(0px)", duration: 0.6, stagger: 0.025, ease: "power3.out" }, 0);
      if (words.length) {
        tl.fromTo(words,
          { x: "-100vw", skewX: 16, rotate: -4, opacity: 0, filter: "blur(14px)" },
          { x: 0, skewX: 0, rotate: 0, opacity: 1, filter: "blur(0px)", duration: 1.15, stagger: 0.11 },
          chars.length ? 0.18 : 0);
      }
      // Blocks marked to come from the right (the questions): the words' flight, mirrored, in turn.
      if (rights.length) {
        tl.fromTo(rights,
          { x: "100vw", skewX: -10, rotate: 2, opacity: 0, filter: "blur(12px)" },
          { x: 0, skewX: 0, rotate: 0, opacity: 1, filter: "blur(0px)", duration: 1.1, stagger: 0.1, clearProps: "filter" },
          words.length ? 0.25 : 0);
      }
      if (items.length) tl.fromTo(items, { opacity: 0, y: 26, filter: "blur(8px)" }, { opacity: 1, y: 0, filter: "blur(0px)", duration: 0.8, stagger: 0.08, ease: "power3.out" }, words.length ? ">-0.7" : 0);
      // One pace for every head, however many words: about a second and a half, start to settled.
      tl.duration(Math.min(1.7, tl.duration()));
      if (mode === "load") { tl.play(); return; }
      const st = ScrollTrigger.create({ trigger: trigger?.() ?? el, start, onEnter: () => tl.play(), onLeaveBack: () => tl.reverse() });
      // Already scrolled past it (a reload part-way down): play it now.
      if (st.scroll() > st.start) tl.play();
    }, el);
    return () => ctx.revert();
  }, [root]);
}

/** A block whose head rises: for server pages that can't hold the hook themselves. */
export function RiseBlock({ mode = "scroll", className = "", children }: { mode?: "scroll" | "load"; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useRise(ref, { mode });
  return <div ref={ref} className={className}>{children}</div>;
}
