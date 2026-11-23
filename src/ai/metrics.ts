// Latency + usage metrics for /dev/metrics (spec 7, A13).
import type { PipelineStage } from "@contracts/types";
import type { PipelineBus } from "./pipeline";

export const STAGE_BUDGET_MS: Record<PipelineStage, [number, number]> = {
  vad: [20, 40], asr: [100, 300], voice: [50, 150], gate: [100, 300], planner: [400, 900], layout: [20, 50], sync: [50, 150],
};

export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return s[idx]!;
}

export interface MetricsSnapshot {
  stages: Record<string, number[]>;
  firstStrokeMs: number[];
  cachedComponentMs: number[];
  usage: { asrMinutes: number; llmInputTokens: number; llmOutputTokens: number; llmCachedTokens: number };
}

const MAX_SAMPLES = 500;

export class Metrics {
  private stages: Record<string, number[]> = {};
  private firstStroke: number[] = [];
  private cached: number[] = [];
  usage = { asrMinutes: 0, llmInputTokens: 0, llmOutputTokens: 0, llmCachedTokens: 0 };
  private listeners = new Set<() => void>();

  attach(bus: PipelineBus) {
    return bus.onType("latency", (e) => this.push((this.stages[e.stage] ??= []), e.ms));
  }

  recordFirstStroke(ms: number) {
    this.push(this.firstStroke, ms);
  }
  recordCachedComponent(ms: number) {
    this.push(this.cached, ms);
  }
  addUsage(u: Partial<Metrics["usage"]>) {
    for (const k of Object.keys(u) as (keyof Metrics["usage"])[]) this.usage[k] += u[k] ?? 0;
    this.changed();
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  snapshot(): MetricsSnapshot {
    return {
      stages: Object.fromEntries(Object.entries(this.stages).map(([k, v]) => [k, [...v]])),
      firstStrokeMs: [...this.firstStroke],
      cachedComponentMs: [...this.cached],
      usage: { ...this.usage },
    };
  }

  private push(arr: number[], ms: number) {
    if (!Number.isFinite(ms) || ms < 0) return;
    arr.push(Math.round(ms * 100) / 100);
    if (arr.length > MAX_SAMPLES) arr.shift();
    this.changed();
  }
  private changed() {
    for (const l of this.listeners) l();
  }
}
