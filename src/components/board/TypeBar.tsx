"use client";
// Under the mic: a line typed here, or the sample talk played, goes to the board as a spoken line does.
import { useEffect, useRef, useState } from "react";
import { playLines, SAMPLE_TALK } from "@/demo/sampleTalk";
import { en } from "@/i18n/en";

const t = en.board.typed;
const timers = { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (x: unknown) => clearTimeout(x as ReturnType<typeof setTimeout>) };
const pill = "pointer-events-auto h-8 rounded-full border border-border bg-surface/95 px-3 text-xs text-ink shadow-sm backdrop-blur";

export function TypeBar({ onLine }: { onLine: (text: string) => void }) {
  const [text, setText] = useState("");
  const [playing, setPlaying] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);

  const toggleSample = () => {
    if (stop.current) { stop.current(); stop.current = null; setPlaying(false); return; }
    setPlaying(true);
    stop.current = playLines(SAMPLE_TALK.lines, onLine, () => { stop.current = null; setPlaying(false); }, timers);
  };

  return (
    <div className="flex flex-wrap items-center justify-center gap-2" data-testid="type-bar">
      <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) onLine(text.trim()); setText(""); }}>
        <input value={text} onChange={(e) => setText(e.target.value)} aria-label={t.label} placeholder={t.placeholder} className={`${pill} w-[min(70vw,300px)] placeholder:text-muted`} />
      </form>
      <button type="button" onClick={toggleSample} aria-pressed={playing} className={pill}>{playing ? t.stopSample : t.sample}</button>
    </div>
  );
}
