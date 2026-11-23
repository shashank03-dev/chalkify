"use client";
// F4 preflight card: green / amber / red with a one-line fix per failure. Never touches the live board.
import { useState } from "react";
import { enG, fmt } from "@/i18n/en-g";
import { runPreflight, summarize, type CheckResult, type PreflightDeps } from "./checks";

const FIX = enG.preflight.fix as Record<string, string>;
const COLOR = { green: "var(--color-success, #1FA971)", amber: "var(--color-accent, #FFB020)", red: "var(--color-danger, #E5484D)" } as const;
const STATUS_COLOR = { pass: COLOR.green, fail: COLOR.red, unknown: COLOR.amber } as const;

export function PreflightCard({ deps, onDone, onSkip }: { deps: PreflightDeps; onDone?: (r: CheckResult[]) => void; onSkip: () => void }) {
  const [results, setResults] = useState<CheckResult[]>([]);
  const [running, setRunning] = useState(false);
  const run = async () => {
    setRunning(true);
    setResults([]);
    const r = await runPreflight(deps, (x) => setResults((prev) => [...prev, x]));
    setRunning(false);
    onDone?.(r);
  };
  const s = results.length && !running ? summarize(results) : null;
  return (
    <section aria-label={enG.preflight.title} className="w-full max-w-md rounded-2xl border p-4" style={{ background: "var(--color-paper, #FCFBF7)", color: "var(--color-ink, #1C1D22)", borderColor: s ? COLOR[s.color] : "color-mix(in srgb, var(--color-muted, #6B6F7B) 30%, transparent)" }}>
      <header className="mb-3 flex items-center justify-between">
        <h2 className="text-lg font-semibold">{enG.preflight.title}</h2>
        <div className="flex gap-2">
          <button type="button" onClick={onSkip} disabled={running} className="rounded-md px-3 py-1 text-sm disabled:opacity-50">{enG.preflight.skip}</button>
          <button type="button" onClick={run} disabled={running} className="rounded-md px-3 py-1 text-sm disabled:opacity-50" style={{ background: "var(--color-primary, #3B3FD8)", color: "#fff" }}>{running ? enG.preflight.running : enG.preflight.run}</button>
        </div>
      </header>
      <ul className="space-y-1.5" aria-live="polite">
        {results.map((r) => (
          <li key={r.id} className="text-sm">
            <span className="mr-2 inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ background: STATUS_COLOR[r.status] }} aria-hidden />
            <span className="font-medium">{enG.preflight.checks[r.id]}</span>: {enG.preflight[r.status]}
            {r.status === "fail" && r.fixKey && <span className="block pl-5" style={{ color: "var(--color-muted, #6B6F7B)" }}>{FIX[r.fixKey.replace("preflight.fix.", "")]}</span>}
            {r.status === "unknown" && <span className="block pl-5" style={{ color: "var(--color-muted, #6B6F7B)" }}>{enG.preflight.unknownNote}{r.degradeMode && ` ${fmt(enG.preflight.degrade, { mode: r.degradeMode })}`}</span>}
          </li>
        ))}
      </ul>
      {s && <p role="status" className="mt-3 text-sm font-medium" style={{ color: COLOR[s.color] }}>{enG.preflight[s.color]}</p>}
    </section>
  );
}
