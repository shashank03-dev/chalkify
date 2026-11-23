"use client";
// Teach-me mode body (spec 4.10). Read-only: it never receives a canvas adapter, so it cannot edit the board.
import { useMemo, useState } from "react";
import type { ComponentRef, StyleProfile, TopicNode } from "@contracts/types";
import { enG, fmt } from "@/i18n/en-g";
import { renderComponentSvg } from "../../library/registry";
import { buildTeachMePrompt, teachMeSteps } from "../../teachme/teachme";

export interface TeachMePanelProps {
  diagram: ComponentRef;
  node: TopicNode | null;
  style: StyleProfile;
  examples: string[];
  /** R's teach-me LLM endpoint. Optional: without it the panel still walks the steps. */
  explain?: (prompt: string) => Promise<string>;
  onClose: () => void;
}

export function TeachMePanel({ diagram, node, style, examples, explain, onClose }: TeachMePanelProps) {
  const steps = useMemo(() => teachMeSteps(diagram, node), [diagram, node]);
  const [i, setI] = useState(0);
  const [q, setQ] = useState("");
  const [answer, setAnswer] = useState<{ state: "idle" | "busy" | "done" | "failed"; text: string }>({ state: "idle", text: "" });
  const cur = steps[Math.min(i, steps.length - 1)];
  const svg = useMemo(() => {
    try { return renderComponentSvg(diagram, cur && cur.step < steps.length - (node?.definition ? 1 : 0) ? cur.step : undefined); } catch { return null; }
  }, [diagram, cur, steps.length, node]);

  const ask = async () => {
    if (!explain || !q.trim()) return;
    setAnswer({ state: "busy", text: "" });
    try { setAnswer({ state: "done", text: await explain(buildTeachMePrompt(diagram, node, style, examples, q.trim())) }); }
    catch { setAnswer({ state: "failed", text: "" }); }
  };

  return (
    <section aria-label={enG.teachMe.title} className="flex h-full w-full max-w-md flex-col gap-3 p-4" style={{ background: "var(--color-paper, #FCFBF7)", color: "var(--color-ink, #1C1D22)" }}>
      <header className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">{enG.teachMe.title}</h2>
        <button type="button" onClick={onClose} className="rounded-md px-2 py-1 text-sm" aria-label={enG.teachMe.close}>×</button>
      </header>
      <p className="text-xs" style={{ color: "var(--color-muted, #6B6F7B)" }}>{enG.teachMe.readOnly}</p>
      {!cur ? <p role="status">{enG.teachMe.unavailable}</p> : (
        <>
          {svg && <div aria-hidden className="rounded-lg border p-2 [&>svg]:h-auto [&>svg]:w-full" style={{ borderColor: "color-mix(in srgb, var(--color-muted, #6B6F7B) 30%, transparent)" }} dangerouslySetInnerHTML={{ __html: svg }} />}
          <div aria-live="polite">
            <p className="text-xs" style={{ color: "var(--color-muted, #6B6F7B)" }}>{fmt(enG.teachMe.step, { n: i + 1, of: steps.length })}</p>
            <h3 className="font-semibold">{cur.title}</h3>
            <p>{cur.text}</p>
          </div>
          <div className="flex gap-2">
            <button type="button" disabled={i === 0} onClick={() => setI(i - 1)} className="rounded-md border px-3 py-1 text-sm disabled:opacity-50" style={{ borderColor: "var(--color-muted, #6B6F7B)" }}>{enG.teachMe.prev}</button>
            <button type="button" disabled={i >= steps.length - 1} onClick={() => setI(i + 1)} className="rounded-md px-3 py-1 text-sm disabled:opacity-50" style={{ background: "var(--color-primary, #3B3FD8)", color: "#fff" }}>{enG.teachMe.next}</button>
          </div>
        </>
      )}
      {explain && (
        <form className="mt-auto flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); void ask(); }}>
          <label className="text-sm font-medium" htmlFor="teachme-q">{enG.teachMe.ask}</label>
          <div className="flex gap-2">
            <input id="teachme-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder={enG.teachMe.askPlaceholder} maxLength={300} className="min-w-0 flex-1 rounded-md border px-2 py-1 text-sm" style={{ borderColor: "var(--color-muted, #6B6F7B)", background: "transparent" }} />
            <button type="submit" disabled={!q.trim() || answer.state === "busy"} className="rounded-md px-3 py-1 text-sm disabled:opacity-50" style={{ background: "var(--color-primary, #3B3FD8)", color: "#fff" }}>{enG.teachMe.send}</button>
          </div>
          {answer.state === "busy" && <p role="status" className="text-sm">{enG.teachMe.thinking}</p>}
          {answer.state === "done" && <p className="whitespace-pre-wrap text-sm">{answer.text}</p>}
          {answer.state === "failed" && <p role="alert" className="text-sm" style={{ color: "var(--color-danger, #E5484D)" }}>{enG.teachMe.failed}</p>}
        </form>
      )}
    </section>
  );
}
