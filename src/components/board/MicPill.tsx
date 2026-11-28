"use client";
// The live dock, bottom centre, with no words on it: a round mic button that opens into the particle stream.
// Opening: the mic's lines draw back to nothing while a hollow square traces itself in their place; the button
// slides right as the pill stretches out of it (gooey neck), and the stream of dots starts pouring out of the button,
// fast-forwarded so it fills the pill as it opens. Closing: every dot is pulled back into the button, the pill
// follows, the square un-traces and the mic draws itself again.
// GSAP runs the story (DrawSVG for the lines). Each run starts from the current values, so a tap mid-animation turns
// it around smoothly. Problems and short notices show in a bubble above; screen readers hear every status.
import { gsap } from "gsap";
import { DrawSVGPlugin } from "gsap/DrawSVGPlugin";
import { RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { LevelMeter } from "@/ai/audio/level";
import type { MicState, StatusKey } from "@/board/listener";
import { en } from "@/i18n/en";
import { buttonX, DOCK, DockCanvas, type DockState, type WaveMode } from "./ParticleWave";

gsap.registerPlugin(DrawSVGPlugin);

const BAD: ReadonlySet<StatusKey> = new Set(["micBlocked", "noMic", "micError", "asrDown"]);
const WAVE: Record<StatusKey, WaveMode> = {
  off: "idle", micBlocked: "idle", noMic: "idle", micError: "idle", asrDown: "idle",
  starting: "thinking", connecting: "thinking", thinking: "thinking", listening: "listening", sleeping: "listening",
};
/** Lucide's mic (24 x 24) as its three lines, and the hollow square (traced from the bottom centre, where the stem was). */
export const MIC = ["M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z", "M19 10v2a7 7 0 0 1-14 0v-2", "M12 19v3"];
export const SQUARE = "M12 20H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2Z";
const BUTTON = 32;

export interface MicPillProps {
  mic: MicState;
  status: StatusKey;
  notice: string | null;
  meter: LevelMeter;
  onStart(): void;
  onStop(): void;
}

export function MicPill({ mic, status, notice, meter, onStart, onStop }: MicPillProps) {
  const failed = BAD.has(status);
  const live = (mic === "on" || mic === "starting") && !failed;
  const line = notice ?? en.board.status[status];
  const [state] = useState<DockState>(() => ({ bx: 0, open: 0, since: -1, ff: 0, pull: 0 }));
  const kickRef = useRef<() => void>(() => undefined);
  const busyRef = useRef(false);
  const btn = useRef<HTMLButtonElement>(null);
  const micLines = useRef<SVGGElement>(null);
  const square = useRef<SVGPathElement>(null);
  const was = useRef(false);

  useEffect(() => {
    gsap.set(square.current, { drawSVG: "0% 0%" });
  }, []);

  useEffect(() => {
    // Places the button from the state; the canvas reads the same state on its next frame.
    const place = () => {
      if (btn.current) btn.current.style.transform = `translate(${buttonX(state.bx) - BUTTON / 2}px, -50%)`;
      kickRef.current();
    };
    place();
    if (live === was.current) return;
    was.current = live;
    busyRef.current = true;
    const lines = micLines.current ? [...micLines.current.children] : [];
    const tl = gsap.timeline({ onUpdate: place, onComplete: () => { busyRef.current = false; place(); } });
    if (live) {
      // The square forms, then the stream starts and fast-forwards, so it pours out and fills the pill as it opens.
      tl.to(lines, { drawSVG: "50% 50%", opacity: 0, duration: 0.18, ease: "power2.in", stagger: 0.02 }, 0)
        .to(square.current, { drawSVG: "0% 100%", duration: 0.26, ease: "power2.inOut" }, 0.08)
        .call(() => void Object.assign(state, { since: performance.now(), ff: 0, pull: 0 }), [], 0.24)
        .to(state, { ff: 1.5, duration: 0.6, ease: "power2.out" }, 0.24)
        .to(state, { bx: 1, duration: 0.55, ease: "power3.out" }, 0.22)
        .to(state, { open: 1, duration: 0.55, ease: "power3.out" }, 0.22);
    } else {
      // Closing: every dot is pulled back into the button, then the pill follows and the mic comes back.
      tl.to(state, { pull: 1, duration: 0.5, ease: "power2.in" }, 0)
        .call(() => void Object.assign(state, { since: -1 }), [], 0.5)
        .to(state, { open: 0, duration: 0.45, ease: "power3.inOut" }, 0.2)
        .to(state, { bx: 0, duration: 0.45, ease: "power3.inOut" }, 0.2)
        .to(square.current, { drawSVG: "100% 100%", duration: 0.2, ease: "power2.inOut" }, 0.55)
        .to(lines, { drawSVG: "0% 100%", opacity: 1, duration: 0.22, ease: "power2.out", stagger: 0.02 }, 0.64);
    }
    // Reduced motion: the same story, over in a moment.
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) tl.timeScale(4);
    return () => {
      tl.kill();
      busyRef.current = false;
    };
  }, [live, state]);

  return (
    <div className="pointer-events-none flex flex-col items-center gap-2" data-testid="mic-pill" data-live={live}>
      {(notice || failed) && (
        <p aria-hidden data-testid="dock-bubble" title={line} className={"pointer-events-auto max-w-[min(92vw,360px)] rounded-full border border-border bg-surface/95 px-3 py-1 text-xs shadow-sm backdrop-blur motion-safe:animate-[dock-in_200ms_cubic-bezier(.23,1,.32,1)] " + (failed ? "text-danger" : "text-ink-2")}>
          {line}
        </p>
      )}
      <p role="status" aria-live="polite" data-testid="mic-status" data-status={status} className="sr-only">
        {line}
      </p>
      <div className="relative" style={{ width: DOCK.w, height: DOCK.h }}>
        <DockCanvas meter={meter} mode={WAVE[status]} state={state} kickRef={kickRef} busyRef={busyRef} className="absolute inset-0 [filter:drop-shadow(0_4px_10px_rgb(28_29_34/0.1))]" />
        <button
          ref={btn}
          type="button"
          onClick={live ? onStop : onStart}
          aria-pressed={live}
          data-testid="mic-toggle"
          style={{ width: BUTTON, height: BUTTON }}
          className={
            "pointer-events-auto absolute left-0 top-1/2 inline-flex items-center justify-center rounded-full focus-visible:rounded-full motion-safe:transition-colors motion-safe:duration-150 [&_svg]:size-[18px] " +
            "bg-primary-solid text-on-primary hover:bg-primary-solid-hover"
          }
        >
          {failed && <RotateCcw aria-hidden />}
          {/* Kept while failed (hidden) so the closing story always has its lines to draw back. */}
          <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={failed ? "hidden" : ""}>
            <g ref={micLines}>
              {MIC.map((d) => <path key={d} d={d} />)}
            </g>
            <path ref={square} d={SQUARE} style={{ strokeDasharray: "0 100" }} />
          </svg>
          <span className="sr-only">{failed ? en.board.retry : live ? en.board.stop : en.board.start}</span>
        </button>
      </div>
    </div>
  );
}
