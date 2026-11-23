"use client";
// Local-only ghost layer rendered in front of the canvas. Never part of the tldraw document.
// The confidence ring and candidate tray (F1) are teacher-only and never synced.
import { useEffect, useState, useSyncExternalStore } from "react";
import { useEditor, useValue } from "tldraw";
import type { GhostLayer } from "@/canvas/adapter";
import { CandidateTray } from "@/canvas/ghost/CandidateTray";
import { ConfidenceRing } from "@/canvas/ghost/ConfidenceRing";
import { thumbnailSvg } from "@/library";
import { en } from "@/i18n/en";

interface Props {
  layer: GhostLayer;
  labels: Record<string, string>;
  /** Component id per topic node, for tray thumbnails. */
  componentFor: Record<string, string | null>;
  /** Latency of the gate call behind the current ghost; null when it timed out or never ran. */
  gateLatencyMs: number | null;
  onPick: (n: number) => void;
}

export function GhostOverlay({ layer, labels, componentFor, gateLatencyMs, onPick }: Props) {
  const editor = useEditor();
  const ghosts = useSyncExternalStore((cb) => layer.subscribe(cb), () => layer.list(), () => layer.list());
  useValue("camera", () => editor.getCamera(), [editor]); // re-render on pan/zoom
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (ghosts.length === 0) return;
    const t = setInterval(() => setNow(Date.now()), 250); // drives the 4 s fade of the ring and tray
    return () => clearInterval(t);
  }, [ghosts.length]);
  if (ghosts.length === 0) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-[300]" aria-live="polite">
      {ghosts.map(({ ghost, at, label }) => {
        const tl = editor.pageToViewport({ x: at.x, y: at.y });
        const z = editor.getZoomLevel();
        const dim = ghost.kind === "library_miss";
        const w = at.w * z, h = at.h * z;
        return (
          <div
            key={ghost.id}
            data-testid="ghost"
            data-kind={ghost.kind}
            className={"ghost-in absolute rounded-xl border-2 border-dashed border-accent bg-accent/10 p-2 " + (dim ? "opacity-60" : "")}
            style={{ left: tl.x, top: tl.y, width: w, height: h }}
          >
            <div className="absolute -left-[10px] -top-[10px]" data-testid="confidence-ring-slot">
              <ConfidenceRing ghost={ghost} viewer="teacher" gateLatencyMs={gateLatencyMs} now={now} width={w} height={h} />
            </div>
            <span className="font-hand text-ai-ink" style={{ fontSize: Math.max(12, 18 * z) }}>{label}</span>
            <div className="pointer-events-auto absolute -bottom-9 left-0 flex items-center gap-2">
              <CandidateTray
                ghost={ghost} viewer="teacher" gateLatencyMs={gateLatencyMs} now={now}
                titleFor={(id) => labels[id] ?? id}
                thumbnailFor={(id) => (componentFor[id] ? thumbnailSvg(componentFor[id]!) : null)}
                onPick={(i) => onPick(i + 1)}
              />
              <span className="rounded bg-surface/90 px-2 py-0.5 text-[11px] text-muted">{en.live.ghostHint}</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}
