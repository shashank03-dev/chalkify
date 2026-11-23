"use client";
// Last metrics snapshot from this browser, shared between /demo, /live and /dev/metrics.
import type { MetricsSnapshot } from "@/ai/metrics";

const KEY = "pipeline-metrics:last";
let last = 0;
let trailing: ReturnType<typeof setTimeout> | null = null;

export function saveMetrics(s: MetricsSnapshot) {
  const now = Date.now();
  if (now - last < 250) {
    // Throttle bursts, but always write the latest snapshot shortly after.
    if (trailing) clearTimeout(trailing);
    trailing = setTimeout(() => saveMetrics(s), 260);
    return;
  }
  last = now;
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...s, savedAt: now }));
  } catch {
    /* private mode or quota: metrics are best-effort */
  }
  window.dispatchEvent(new CustomEvent("pipeline-metrics"));
}

export function loadMetrics(): (MetricsSnapshot & { savedAt: number }) | null {
  try {
    const v = localStorage.getItem(KEY);
    return v ? (JSON.parse(v) as MetricsSnapshot & { savedAt: number }) : null;
  } catch {
    return null;
  }
}
