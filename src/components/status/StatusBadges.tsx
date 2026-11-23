"use client";
// Degradation badges (spec 8). Only non-OK states are shown, so a healthy class shows nothing extra.
import type { ServiceName, ServiceStatus } from "@contracts/types";
import { en } from "@/i18n/en";

export interface StatusState {
  services: Record<ServiceName, ServiceStatus>;
  muted: boolean;
  paused: boolean;
  voiceRecognised: boolean | null;
}

const ORDER: ServiceName[] = ["asr", "llm", "voice", "sync", "supabase"];

export function badgesFor(s: StatusState): { id: string; text: string; tone: "warn" | "down" | "info" }[] {
  const out: { id: string; text: string; tone: "warn" | "down" | "info" }[] = [];
  if (s.muted) out.push({ id: "muted", text: en.status.muted, tone: "info" });
  if (s.paused) out.push({ id: "paused", text: en.status.paused, tone: "down" });
  if (s.voiceRecognised === false) out.push({ id: "voice-badge", text: en.status.voiceNotRecognised, tone: "warn" });
  for (const name of ORDER) {
    const st = s.services[name];
    if (st !== "ok") out.push({ id: name, text: en.status[name][st], tone: st === "down" ? "down" : "warn" });
  }
  return out;
}

export function StatusBadges(props: StatusState) {
  const badges = badgesFor(props);
  return (
    <ul aria-label={en.status.label} aria-live="polite" className="flex flex-wrap gap-2">
      {badges.map((b) => (
        <li
          key={b.id}
          data-testid={`badge-${b.id}`}
          className={
            "rounded-full px-3 py-1 text-xs font-medium " +
            (b.tone === "down" ? "bg-danger/15 text-danger" : b.tone === "warn" ? "bg-accent/20 text-ink" : "bg-primary/10 text-primary")
          }
        >
          {b.text}
        </li>
      ))}
    </ul>
  );
}
