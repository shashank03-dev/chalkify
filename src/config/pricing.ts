// Prices for the cost dashboard (spec A13). Estimates checked Nov 2026; never hard-code prices in UI.
export const PRICING = {
  checkedOn: "2026-11-23",
  asr: { provider: "deepgram-nova-3", usdPerMinute: 0.0077 },
  llm: {
    gate: { model: "gemini-flash-lite-latest", usdPerMInput: 0.1, usdPerMOutput: 0.4, usdPerMCachedInput: 0.025 },
    planner: { model: "gemini-flash-latest", usdPerMInput: 0.3, usdPerMOutput: 2.5, usdPerMCachedInput: 0.075 },
  },
  fixedMonthlyUsd: { supabasePro: 25, cloudflareWorkers: 5 },
  // Expected range per class-hour from the research report, shown next to actuals.
  expectedPerClassHourUsd: { min: 0.75, max: 1.25 },
} as const;

export type UsageKind = "asr_minutes" | "llm_input_tokens" | "llm_output_tokens";

/** Cost of one usage event in USD. Token kinds use the given model's rate. */
export function costOf(kind: UsageKind, units: number, model: "gate" | "planner" = "gate"): number {
  if (!Number.isFinite(units) || units <= 0) return 0;
  if (kind === "asr_minutes") return units * PRICING.asr.usdPerMinute;
  const m = PRICING.llm[model];
  return (units / 1_000_000) * (kind === "llm_input_tokens" ? m.usdPerMInput : m.usdPerMOutput);
}
