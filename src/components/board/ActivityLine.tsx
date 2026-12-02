"use client";
// One quiet line under the mic pill: what was heard and what the board did about it ("“draw a square inside a
// circle” → Drew circle · Drew square"). Built from what actually ran, never from the AI's intentions. Fades after
// a few seconds; screen readers hear it once.
import { useEffect, useState } from "react";
import type { Activity, Did } from "@/board/session";
import { en } from "@/i18n/en";

export const ACTIVITY_MS = 7000;
const SAID_MAX = 48;

export function didText(d: Did): string {
  const t = en.board.activity;
  switch (d.k) {
    case "animated": return t.animated[d.motion](d.what);
    case "run": return t.run[d.c];
    case "cleared": case "undid": case "camera": case "unsure": case "missing": case "repeat": case "failed": case "whole_only": case "kept_clean": case "took_back": case "run_failed": return t[d.k];
    default: return t[d.k](d.what);
  }
}

export function activityText(a: Activity): { said: string; did: string } {
  const said = a.said.length > SAID_MAX ? `${a.said.slice(0, SAID_MAX - 1).trimEnd()}…` : a.said;
  return { said, did: a.did.map(didText).join(" · ") };
}

export function ActivityLine({ activity }: { activity: Activity | null }) {
  const [shown, setShown] = useState<Activity | null>(null);
  useEffect(() => {
    if (!activity) return;
    queueMicrotask(() => setShown(activity));
    const t = setTimeout(() => setShown((s) => (s?.id === activity.id ? null : s)), ACTIVITY_MS);
    return () => clearTimeout(t);
  }, [activity]);
  if (!shown) return null;
  const { said, did } = activityText(shown);
  return (
    <p role="status" aria-live="polite" aria-label={en.board.activity.label} data-testid="activity" className="pointer-events-none max-w-[min(92vw,640px)] truncate rounded-full border border-border bg-surface/90 px-3 py-1 text-xs text-ink-2 shadow-sm backdrop-blur">
      <span className="text-muted">“{said}”</span> <span aria-hidden>→</span> <span className="text-ink">{did}</span>
    </p>
  );
}
