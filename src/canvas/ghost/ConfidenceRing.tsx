"use client";
// F1: subtle amber ring around a ghost whose fill shows gate confidence. Teacher-only, local ghost layer.
import type { Ghost } from "@contracts/types";
import { enG, fmt } from "@/i18n/en-g";
import { computeGhostCue, ghostOpacity, ringLabel, type Viewer } from "./ghostCue";

export interface ConfidenceRingProps { ghost: Ghost | null; viewer: Viewer; gateLatencyMs: number | null; now: number; width: number; height: number }

export function ConfidenceRing({ ghost, viewer, gateLatencyMs, now, width, height }: ConfidenceRingProps) {
  const cue = computeGhostCue({ ghost, viewer, gateLatencyMs, now });
  if (!cue.showRing || !ghost) return null;
  const pad = 10, rx = 14;
  const w = width + 2 * pad, h = height + 2 * pad;
  const perimeter = 2 * (w + h - 4 * rx) + 2 * Math.PI * rx;
  return (
    <svg
      width={w}
      height={h}
      style={{ position: "absolute", left: -pad, top: -pad, pointerEvents: "none", opacity: ghostOpacity(ghost, now), overflow: "visible" }}
      role="img"
      aria-label={fmt(enG.ghost.ringLabel, { level: ringLabel(cue.ringFill) })}
    >
      <rect x={1} y={1} width={w - 2} height={h - 2} rx={rx} fill="none" stroke="var(--color-accent, #FFB020)" strokeOpacity={0.25} strokeWidth={3} />
      <rect x={1} y={1} width={w - 2} height={h - 2} rx={rx} fill="none" stroke="var(--color-accent, #FFB020)" strokeWidth={3} strokeLinecap="round" strokeDasharray={`${(perimeter * cue.ringFill).toFixed(1)} ${perimeter.toFixed(1)}`} />
    </svg>
  );
}
