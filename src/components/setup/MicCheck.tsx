"use client";
// The Mic check (session-setup skill rule 3): they say a line or two; it shows what it heard, the names it knew, and
// which roadmap items each line would cover. Nothing is drawn. Skippable, and a blocked mic only says so.
import { Mic, Square } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { startCapture } from "@/ai/audio/capture";
import { BrowserAsr, type WsLike } from "@/board/asr";
import { fetchAsrToken } from "@/board/client";
import { Listener, type MicState } from "@/board/listener";
import type { Roadmap } from "@/board/roadmap";
import { micCheck } from "@/setup/lesson";
import { en } from "@/i18n/en";

const t = en.setup;

/** `keyterms`: names speech should know (a demo's product and parts); `names`: names to mark when heard. */
/** `extra`: more under a heard line (the demo's one-click aliases); `label`: the button's words. */
export function MicCheck({ roadmap, names = [], keyterms = [], onLine, extra, label, testId = "mic-check" }: { roadmap: Roadmap | null; names?: string[]; keyterms?: string[]; onLine?: (line: string) => void; extra?: (line: string) => React.ReactNode; label?: string; testId?: string }) {
  const [mic, setMic] = useState<MicState>("off");
  const [lines, setLines] = useState<string[]>([]);
  const listener = useRef<Listener | null>(null);
  const onLineRef = useRef(onLine);
  useEffect(() => { onLineRef.current = onLine; }, [onLine]);

  // One speech socket per set of keyterms (a fresh array each render must not restart it).
  const terms = keyterms.join("\n");
  useEffect(() => {
    const speech = new BrowserAsr({ getToken: () => fetchAsrToken(), openSocket: (url, protocols) => new WebSocket(url, protocols) as unknown as WsLike });
    if (terms) speech.setKeyterms(terms.split("\n"));
    const off = speech.onEvent((e) => {
      if (e.type !== "final" || !e.text.trim()) return;
      setLines((l) => [...l, e.text].slice(-3));
      onLineRef.current?.(e.text);
    });
    const l = new Listener(speech, (onFrame) => startCapture((pcm, isSpeech) => onFrame(pcm, isSpeech)));
    listener.current = l;
    const offMic = l.subscribe(setMic);
    return () => { off(); offMic(); l.stop(); listener.current = null; };
  }, [terms]);

  const on = mic === "on" || mic === "starting";
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => (on ? listener.current?.stop() : void listener.current?.start())} data-testid={testId} aria-pressed={on}
          className="inline-flex h-9 items-center gap-2 rounded-full border border-border bg-surface px-4 text-sm text-ink motion-safe:transition-colors motion-safe:duration-150 hover:bg-surface-2 [&_svg]:size-4">
          {on ? <Square aria-hidden /> : <Mic aria-hidden />}{on ? t.micStop : (label ?? t.micStart)}
        </button>
        <p role="status" data-testid={`${testId}-status`} className="text-sm text-muted">
          {mic === "on" ? t.micListening : mic === "blocked" || mic === "nomic" ? t.micDenied : mic === "error" ? t.micFailed : ""}
        </p>
      </div>
      {lines.length > 0 && (
        <ol aria-label={t.heard} data-testid={`${testId}-lines`} className="flex flex-col gap-2">
          {lines.map((line, i) => {
            const r = roadmap ? micCheck(line, roadmap, names) : { covers: [], names: [] };
            return (
              <li key={`${i}${line}`} className="rounded-xl border border-border bg-surface px-3 py-2 text-sm">
                <p className="text-ink">“{line}”</p>
                <p className="mt-1 text-muted">
                  {r.names.length > 0 && <>{t.names}: <span className="text-ink">{r.names.join(", ")}</span>. </>}
                  {t.covers}: <span className="text-ink">{r.covers.length ? r.covers.join(", ") : t.nothing}</span>
                </p>
                {extra?.(line)}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
