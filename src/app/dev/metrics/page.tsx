"use client";
// /dev/metrics: per-stage latency vs budget (A13) and the cost dashboard priced from src/config/pricing.ts.
import { useEffect, useState } from "react";
import { PRICING, costOf } from "@/config/pricing";
import { percentile, STAGE_BUDGET_MS } from "@/ai/metrics";
import { loadMetrics } from "@/components/live/metricsStore";
import { en } from "@/i18n/en";
import type { PipelineStage } from "@contracts/types";

const STAGES = Object.keys(STAGE_BUDGET_MS) as PipelineStage[];
const ms = (v: number | null) => (v === null ? "–" : `${v.toFixed(1)}`);

export default function Metrics() {
  const [m, setM] = useState<ReturnType<typeof loadMetrics>>(null);
  useEffect(() => {
    const on = () => setM(loadMetrics());
    on();
    window.addEventListener("pipeline-metrics", on);
    window.addEventListener("storage", on);
    return () => {
      window.removeEventListener("pipeline-metrics", on);
      window.removeEventListener("storage", on);
    };
  }, []);
  const u = m?.usage;
  const cost = u ? costOf("asr_minutes", u.asrMinutes) + costOf("llm_input_tokens", u.llmInputTokens) + costOf("llm_output_tokens", u.llmOutputTokens) : 0;
  const rows: [string, number[] | undefined, [number, number] | null][] = [
    ...STAGES.map((s) => [s, m?.stages[s], STAGE_BUDGET_MS[s]] as [string, number[] | undefined, [number, number]]),
    [en.demo.firstStroke, m?.firstStrokeMs, [0, 1500]],
    [en.demo.cached, m?.cachedComponentMs, [0, 50]],
  ];
  return (
    <main id="main" className="mx-auto max-w-4xl px-4 py-8">
      <h1 className="text-2xl font-semibold">{en.metrics.title}</h1>
      <p className="mt-1 text-sm text-muted">{en.metrics.intro} {en.metrics.total15}</p>
      <table className="mt-6 w-full text-sm" data-testid="metrics-table">
        <thead className="text-left text-muted">
          <tr><th className="py-2">{en.metrics.stage}</th><th>{en.metrics.p50}</th><th>{en.metrics.p95}</th><th>{en.metrics.budget}</th><th>{en.metrics.n}</th></tr>
        </thead>
        <tbody>
          {rows.map(([name, xs, budget]) => {
            const p95 = percentile(xs ?? [], 95);
            const over = budget && p95 !== null && p95 > budget[1];
            return (
              <tr key={name} className="border-t border-border">
                <td className="py-2">{name}</td>
                <td>{ms(percentile(xs ?? [], 50))}</td>
                <td className={over ? "text-danger" : ""}>{ms(p95)}</td>
                <td className="text-muted">{budget ? `${budget[0]}–${budget[1]} ms` : ""}</td>
                <td>{xs?.length ?? 0}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!m && <p className="mt-4 text-muted">{en.metrics.empty}</p>}
      <h2 className="mt-10 text-xl font-semibold">{en.metrics.costTitle}</h2>
      <p className="text-sm text-muted">{en.metrics.costIntro}</p>
      {/* TODO(Chalkify): read per-lecture usage_events from Supabase for the Phase 2 cost dashboard [src/app/dev/metrics/page.tsx] */}
      <dl className="mt-4 grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
        <div><dt className="text-muted">{en.metrics.asrMinutes}</dt><dd>{(u?.asrMinutes ?? 0).toFixed(2)}</dd></div>
        <div><dt className="text-muted">{en.metrics.inputTokens}</dt><dd>{u?.llmInputTokens ?? 0}</dd></div>
        <div><dt className="text-muted">{en.metrics.outputTokens}</dt><dd>{u?.llmOutputTokens ?? 0}</dd></div>
        <div><dt className="text-muted">{en.metrics.cachedTokens}</dt><dd>{u?.llmCachedTokens ?? 0}</dd></div>
        <div><dt className="text-muted">{en.metrics.total}</dt><dd data-testid="cost-total">${cost.toFixed(4)}</dd></div>
        <div><dt className="text-muted">{en.metrics.perHour}</dt><dd>${PRICING.expectedPerClassHourUsd.min}–${PRICING.expectedPerClassHourUsd.max}</dd></div>
        <div><dt className="text-muted">{en.metrics.fixed}</dt><dd>${PRICING.fixedMonthlyUsd.supabasePro + PRICING.fixedMonthlyUsd.cloudflareWorkers}/mo</dd></div>
      </dl>
    </main>
  );
}
