"use client";
// /demo: a scripted lecture through the real pipeline (demo ASR + rules LLM + demo verifier). No mic, no login.
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { DEMO_BUNDLES } from "@/modes/demo/scripts";
import { percentile } from "@/ai/metrics";
import { en } from "@/i18n/en";
import { loadMetrics } from "./metricsStore";

const LiveClassroom = dynamic(() => import("./LiveClassroom").then((m) => m.LiveClassroom), { ssr: false, loading: () => <p className="p-6 text-muted">{en.common.loading}</p> });

export function DemoRunner() {
  const q = useSearchParams();
  const bundle = DEMO_BUNDLES.find((b) => b.script.id === q.get("script")) ?? DEMO_BUNDLES[0]!;
  const simulate = { asr: q.get("asr") === "off", voice: q.get("voice") === "off", llm: q.get("llm") === "off" };
  const [state, setState] = useState<"idle" | "playing" | "done">("idle");
  const [m, setM] = useState<ReturnType<typeof loadMetrics>>(null);
  useEffect(() => {
    const on = () => setM(loadMetrics());
    window.addEventListener("pipeline-metrics", on);
    return () => window.removeEventListener("pipeline-metrics", on);
  }, []);
  const fmt = (xs: number[] | undefined) => {
    const p50 = percentile(xs ?? [], 50);
    return p50 === null ? "–" : `${p50.toFixed(1)} ms`;
  };
  return (
    <div className="relative">
      <LiveClassroom
        lectureId="demo" orgId="demo" topicMap={bundle.topicMap} mode="demo" presenterId="teacher" presenterName="Demo teacher"
        demo={bundle} onDemoState={setState} simulate={simulate}
      />
      <aside aria-label={en.demo.metricsTitle} data-testid="demo-metrics" className="pointer-events-none absolute right-4 top-16 z-[400] w-64 rounded-xl border border-border bg-surface/95 p-3 text-xs shadow">
        <p className="mb-1 font-semibold">{en.demo.title}</p>
        <p className="mb-2 text-muted">{state === "done" ? en.demo.done : en.demo.intro}</p>
        <dl className="grid grid-cols-[1fr_auto] gap-x-2 gap-y-1">
          <dt>{en.demo.firstStroke}</dt>
          <dd data-testid="metric-first-stroke" data-n={m?.firstStrokeMs.length ?? 0}>{fmt(m?.firstStrokeMs)}</dd>
          <dt>{en.demo.cached}</dt>
          <dd data-testid="metric-cached" data-n={m?.cachedComponentMs.length ?? 0}>{fmt(m?.cachedComponentMs)}</dd>
        </dl>
        <p className="mt-2 text-muted">{en.demo.target(1500)} · {en.demo.target(50)}</p>
      </aside>
    </div>
  );
}
