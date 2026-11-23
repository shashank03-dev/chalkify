"use client";
// Session replay body (spec 4.10): scrubber over transcript segments and board ops.
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { BoardOp, TranscriptSegment } from "@contracts/types";
import { enG, fmt } from "@/i18n/en-g";
import { buildTimeline, formatClock, segmentMarks, stateAt, type ReplayState } from "../../replay/timeline";

export interface ReplayPageProps {
  segments: TranscriptSegment[];
  ops: BoardOp[];
  renderBoard: (state: ReplayState, t: number) => ReactNode;
  /** Exports the board as it is at the scrubber position. */
  onExportPdf?: (state: ReplayState) => Promise<void>;
}

export function ReplayPage({ segments, ops, renderBoard, onExportPdf }: ReplayPageProps) {
  const tl = useMemo(() => buildTimeline(segments, ops), [segments, ops]);
  const [t, setT] = useState(tl.start);
  const [playing, setPlaying] = useState(false);
  const [exporting, setExporting] = useState<"idle" | "busy" | "failed">("idle");
  const raf = useRef(0);
  const state = useMemo(() => stateAt(tl, t), [tl, t]);
  const marks = useMemo(() => segmentMarks(tl), [tl]);

  // A new timeline restarts the scrubber (adjust state during render instead of an effect).
  const [seenStart, setSeenStart] = useState(tl.start);
  if (seenStart !== tl.start) { setSeenStart(tl.start); setT(tl.start); }
  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const step = (now: number) => {
      const dt = now - last;
      last = now;
      setT((x) => {
        const n = Math.min(tl.end, x + dt);
        if (n >= tl.end) setPlaying(false);
        return n;
      });
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [playing, tl.end]);

  if (tl.end <= tl.start && !tl.ops.length && !tl.segments.length) {
    return <p role="status" className="p-8 text-center" style={{ color: "var(--color-muted, #6B6F7B)" }}>{enG.replay.empty}</p>;
  }

  const onKey = (e: KeyboardEvent) => {
    if (e.key === " ") { e.preventDefault(); setPlaying((p) => !p && t < tl.end); }
    else if (e.key === "ArrowRight") setT((x) => Math.min(tl.end, x + 5000));
    else if (e.key === "ArrowLeft") setT((x) => Math.max(tl.start, x - 5000));
  };
  const runExport = async () => {
    if (!onExportPdf) return;
    setExporting("busy");
    try { await onExportPdf(state); setExporting("idle"); } catch { setExporting("failed"); }
  };

  return (
    <div className="flex h-full flex-col" style={{ background: "var(--color-paper, #FCFBF7)", color: "var(--color-ink, #1C1D22)" }} onKeyDown={onKey}>
      <div className="relative min-h-0 flex-1">{renderBoard(state, t)}</div>
      <p className="min-h-[2.5rem] px-4 py-2 text-center text-base" aria-live="polite">{state.segment?.text ?? <span style={{ color: "var(--color-muted, #6B6F7B)" }}>{enG.replay.noCaption}</span>}</p>
      <div className="flex items-center gap-3 border-t px-4 py-3" style={{ borderColor: "color-mix(in srgb, var(--color-muted, #6B6F7B) 30%, transparent)" }}>
        <button type="button" onClick={() => setPlaying((p) => !p && t < tl.end)} className="rounded-md px-3 py-1 text-sm font-medium" style={{ background: "var(--color-primary, #3B3FD8)", color: "#fff" }}>
          {playing ? enG.replay.pause : enG.replay.play}
        </button>
        <span className="w-12 text-right font-mono text-xs tabular-nums">{formatClock(t - tl.start)}</span>
        <input type="range" min={tl.start} max={Math.max(tl.end, tl.start + 1)} step={100} value={t} onChange={(e) => { setPlaying(false); setT(Number(e.target.value)); }} aria-label={enG.replay.scrubber} aria-valuetext={formatClock(t - tl.start)} className="flex-1 accent-[var(--color-primary,#3B3FD8)]" />
        <span className="w-12 font-mono text-xs tabular-nums">{formatClock(tl.end - tl.start)}</span>
        {onExportPdf && (
          <button type="button" onClick={runExport} disabled={exporting === "busy"} className="rounded-md border px-3 py-1 text-sm disabled:opacity-60" style={{ borderColor: "var(--color-muted, #6B6F7B)" }}>
            {exporting === "busy" ? enG.replay.exporting : enG.replay.export}
          </button>
        )}
      </div>
      {exporting === "failed" && <p role="alert" className="px-4 pb-2 text-sm" style={{ color: "var(--color-danger, #E5484D)" }}>{enG.replay.exportFailed}</p>}
      {marks.length > 0 && (
        <ol className="max-h-40 overflow-y-auto border-t px-4 py-2 text-sm" style={{ borderColor: "color-mix(in srgb, var(--color-muted, #6B6F7B) 30%, transparent)" }}>
          {marks.map((m) => (
            <li key={m.t}>
              <button type="button" onClick={() => { setPlaying(false); setT(m.t); }} aria-label={fmt(enG.replay.jump, { time: formatClock(m.t - tl.start) })} className="flex w-full gap-3 rounded px-1 py-0.5 text-left hover:underline">
                <span className="font-mono text-xs tabular-nums" style={{ color: "var(--color-muted, #6B6F7B)" }}>{formatClock(m.t - tl.start)}</span>
                <span>{m.label}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
