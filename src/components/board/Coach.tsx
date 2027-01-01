"use client";
// The first-board tour (src/board/coach.ts): one card at a time, in the site's look, with the step's helper from the
// landing page, pointing at the real control. It never blocks the board: only the card takes the pointer, and the
// control it points at stays free to press. Escape or Skip ends it; it is never shown again in this browser.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { siteFonts } from "@/components/site/fonts";
import { afterEvent, cardSpot, COACH_STEPS, eventsOf, markCoachDone } from "@/board/coach";
import type { Activity } from "@/board/session";
import { artUrl } from "@/site/cast";
import { en } from "@/i18n/en";

const t = en.board.coach;

/** The screen box of a step's target: its control, or a band across the middle of the board. */
function targetBox(target: string): { x: number; y: number; w: number; h: number } {
  const el = target === "board" ? null : document.querySelector<HTMLElement>(`[data-testid="${target}"]`);
  if (el) { const r = el.getBoundingClientRect(); if (r.width || r.height) return { x: r.left, y: r.top, w: r.width, h: r.height }; }
  return { x: innerWidth * 0.3, y: innerHeight * 0.42, w: innerWidth * 0.4, h: 1 };
}

/**
 * `undone`: changes each time Z (or the strip's undo) takes a step back: that raises a notice, not an activity line, as
 * saying "scratch that" does. `onStart`: what the last button, Start talking, does when the mic is not already on.
 */
export function Coach({ mic, activity, undone, onDone, onStart }: { mic: boolean; activity: Activity | null; undone: number; onDone: () => void; onStart: () => void }) {
  const [step, setStep] = useState(0);
  const card = useRef<HTMLDivElement>(null);
  const [spot, setSpot] = useState<ReturnType<typeof cardSpot> | null>(null);
  const s = COACH_STEPS[step];

  const finish = () => { markCoachDone(window.localStorage); onDone(); };

  // Done by doing: the step moves on when the board sees the thing it asked for (adjusted while rendering, as React
  // advises for state that follows a prop).
  const [seen, setSeen] = useState({ mic, activity, undone });
  if (seen.mic !== mic || seen.activity !== activity || seen.undone !== undone) {
    setSeen({ mic, activity, undone });
    let n = step;
    if (mic && !seen.mic) n = afterEvent(n, "mic");
    if (activity !== seen.activity) for (const e of eventsOf(activity)) n = afterEvent(n, e);
    if (undone && undone !== seen.undone) n = afterEvent(n, "undid");
    if (n !== step) setStep(n);
  }
  // Past the last step (the last one waited for something that came): over.
  useEffect(() => {
    if (!COACH_STEPS[step]) { markCoachDone(window.localStorage); onDone(); }
  }, [step, onDone]);

  // Placed against its target, again whenever the screen or the controls move (the mic pill opens, the panel slides).
  useLayoutEffect(() => {
    if (!s) return;
    let frame = 0;
    const place = () => {
      frame = 0;
      const c = card.current;
      if (c) setSpot(cardSpot(targetBox(s.target), { w: c.offsetWidth, h: c.offsetHeight }, { w: innerWidth, h: innerHeight }));
    };
    const later = () => { if (!frame) frame = requestAnimationFrame(place); };
    place();
    addEventListener("resize", later);
    const t1 = setInterval(later, 400);
    return () => { cancelAnimationFrame(frame); removeEventListener("resize", later); clearInterval(t1); };
  }, [s]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); markCoachDone(window.localStorage); onDone(); } };
    addEventListener("keydown", onKey, true);
    return () => removeEventListener("keydown", onKey, true);
  }, [onDone]);

  if (!s) return null;
  const words = t.steps[s.id as keyof typeof t.steps];
  const last = step === COACH_STEPS.length - 1;
  return (
    // Only the card is in the site's look: [data-site] paints the site's page colour, which on the full-screen layer
    // hid the whole board.
    <div className="pointer-events-none fixed inset-0 z-[500]">
      <div
        ref={card}
        data-site
        role="dialog"
        aria-label={t.label}
        data-testid="coach"
        data-step={s.id}
        className={`${siteFonts} coach-card pointer-events-auto`}
        data-above={spot?.above ? "" : undefined}
        style={{ left: spot?.x ?? -9999, top: spot?.y ?? -9999, "--point": `${spot?.pointX ?? 0}px` } as React.CSSProperties}
      >
        {/* The helper from the landing page, the same boiling art. */}
        {/* eslint-disable-next-line @next/next/no-img-element -- a static, cached SVG from /art; next/image adds nothing */}
        <img key={s.id} src={artUrl(`char-${s.id}`)} alt="" width={56} height={62} className="coach-char" />
        <div className="min-w-0 flex-1">
          <p className="flex items-baseline justify-between gap-3">
            <span className="text-[15px] font-medium text-s-ink">{words.title}</span>
            <span className="text-[12px] tabular-nums text-s-faint">{t.step(step + 1, COACH_STEPS.length)}</span>
          </p>
          <p aria-live="polite" className="mt-1 text-[14px] leading-[1.45] text-s-ink-2">{words.text}</p>
          {words.wait && <p className="mt-2 text-[12.5px] text-s-muted">{words.wait}</p>}
          <div className="mt-3 flex items-center justify-between gap-2">
            {!last ? <button type="button" onClick={finish} className="coach-skip">{t.skip}</button> : <span />}
            <button type="button" autoFocus onClick={() => { if (!last) return setStep(step + 1); finish(); if (!mic) onStart(); }} data-testid="coach-next" className="s-key coach-next">{last ? t.done : t.next}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
