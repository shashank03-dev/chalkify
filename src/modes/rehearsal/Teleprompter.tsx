"use client";
// Small teleprompter strip for rehearsal: highlights the current script line (spec 4.11).
import { useEffect, useRef } from "react";
import { enG, fmt } from "@/i18n/en-g";
import type { ScriptLine } from "./align";

export function Teleprompter({ lines, index, offScript, preload }: { lines: ScriptLine[]; index: number; offScript: boolean; preload: { ready: number; failed: number } }) {
  const cur = useRef<HTMLLIElement>(null);
  useEffect(() => { cur.current?.scrollIntoView?.({ block: "center", behavior: "smooth" }); }, [index]);
  return (
    <section aria-label={enG.rehearsal.teleprompter} className="flex max-h-28 flex-col border-t text-sm" style={{ background: "var(--color-paper, #FCFBF7)", color: "var(--color-ink, #1C1D22)", borderColor: "color-mix(in srgb, var(--color-muted, #6B6F7B) 30%, transparent)" }}>
      <div className="flex justify-between px-3 py-1 text-xs" style={{ color: "var(--color-muted, #6B6F7B)" }}>
        <span>{fmt(enG.rehearsal.preloaded, { ready: preload.ready })}{preload.failed > 0 && ` · ${fmt(enG.rehearsal.preloadFailed, { n: preload.failed })}`}</span>
        {offScript && <span role="status" style={{ color: "var(--color-accent, #FFB020)" }}>{enG.rehearsal.offScript}</span>}
      </div>
      <ol className="overflow-y-auto px-3 pb-2">
        {lines.map((l, i) => (
          <li key={l.id} ref={i === index ? cur : undefined} aria-current={i === index ? "true" : undefined} className="rounded px-1" style={i === index ? { background: "color-mix(in srgb, var(--color-primary, #3B3FD8) 14%, transparent)", fontWeight: 600 } : { opacity: i < index ? 0.5 : 0.8 }}>
            {l.text}
          </li>
        ))}
      </ol>
    </section>
  );
}
