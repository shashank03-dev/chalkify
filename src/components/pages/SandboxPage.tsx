"use client";
// Sandbox body (spec 4.11): practice board, never broadcast to students.
import { useEffect, useState, type ReactNode } from "react";
import type { OrchestratorEvent, TranscriptSegment } from "@contracts/types";
import { enG } from "@/i18n/en-g";
import { routeSegment } from "../../ai/confusion/routing";

export interface SandboxPageProps {
  /** Pipeline events for the sandbox room (R). Its sync sender must be wrapped with guardBroadcast("sandbox"). */
  subscribe: (onEvent: (e: OrchestratorEvent) => void) => () => void;
  renderBoard: () => ReactNode;
  onExit: () => void;
}

export function SandboxPage({ subscribe, renderBoard, onExit }: SandboxPageProps) {
  const [heard, setHeard] = useState<TranscriptSegment[]>([]);
  useEffect(() => subscribe((e) => { if (e.type === "transcript" && e.segment.is_final) setHeard((h) => [...h.slice(-19), e.segment]); }), [subscribe]);
  return (
    <div className="flex h-full flex-col" style={{ background: "var(--color-paper, #FCFBF7)", color: "var(--color-ink, #1C1D22)" }}>
      <div role="status" className="flex items-center justify-between gap-3 px-4 py-2 text-sm" style={{ background: "color-mix(in srgb, var(--color-accent, #FFB020) 22%, transparent)" }}>
        <span>{enG.sandbox.banner}</span>
        <button type="button" onClick={onExit} className="rounded-md border px-3 py-1" style={{ borderColor: "var(--color-ink, #1C1D22)" }}>{enG.sandbox.exit}</button>
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">{renderBoard()}</div>
        <section aria-label={enG.sandbox.transcript} className="w-72 overflow-y-auto border-l p-3 text-sm" style={{ borderColor: "color-mix(in srgb, var(--color-muted, #6B6F7B) 30%, transparent)" }}>
          <h2 className="mb-2 font-semibold">{enG.sandbox.transcript}</h2>
          {heard.length === 0 ? <p style={{ color: "var(--color-muted, #6B6F7B)" }}>{enG.sandbox.nothingYet}</p> : (
            <ul className="space-y-2">
              {heard.map((s) => {
                const r = routeSegment(s);
                return (
                  <li key={s.id} style={{ opacity: r.kind === "teacher" ? 1 : 0.55 }}>
                    {s.text}
                    {r.kind === "student_question" && <span className="block text-xs" style={{ color: "var(--color-primary, #3B3FD8)" }}>{enG.studentQuestion.hint}</span>}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
