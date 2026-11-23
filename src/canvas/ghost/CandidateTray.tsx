"use client";
// F1: candidate tray (keys 1–3) when the top two candidates are within 0.10. Teacher-only, no numbers.
// Key handling lives in R's hotkey handler (HOTKEYS.pickAlternative); this renders and handles clicks.
import type { Ghost } from "@contracts/types";
import { enG, fmt } from "@/i18n/en-g";
import { computeGhostCue, ghostOpacity, type Viewer } from "./ghostCue";

export interface CandidateTrayProps {
  ghost: Ghost | null;
  viewer: Viewer;
  gateLatencyMs: number | null;
  now: number;
  titleFor: (nodeId: string) => string;
  thumbnailFor: (nodeId: string) => string | null; // SVG markup from our own renderer
  onPick: (index: number, nodeId: string) => void;
}

export function CandidateTray({ ghost, viewer, gateLatencyMs, now, titleFor, thumbnailFor, onPick }: CandidateTrayProps) {
  const cue = computeGhostCue({ ghost, viewer, gateLatencyMs, now });
  if (!cue.showTray || !ghost) return null;
  return (
    <div role="group" aria-label={enG.ghost.trayTitle} className="flex gap-2 rounded-xl border p-2 shadow-sm" style={{ background: "var(--color-paper, #FCFBF7)", borderColor: "var(--color-accent, #FFB020)", opacity: ghostOpacity(ghost, now) }}>
      <span className="self-center px-1 text-xs" style={{ color: "var(--color-muted, #6B6F7B)" }}>{enG.ghost.trayTitle}</span>
      {cue.tray.map((c, i) => {
        const thumb = thumbnailFor(c.node_id);
        return (
          <button
            key={c.node_id}
            type="button"
            onClick={() => onPick(i, c.node_id)}
            aria-label={fmt(enG.ghost.trayPick, { n: i + 1 }) + `: ${titleFor(c.node_id)}`}
            className="flex w-28 flex-col items-center gap-1 rounded-lg border p-1 text-xs focus-visible:outline-2"
            style={{ borderColor: "var(--color-muted, #6B6F7B)", color: "var(--color-ink, #1C1D22)" }}
          >
            <kbd className="self-start rounded px-1 font-mono text-[10px]" style={{ background: "var(--color-accent, #FFB020)", color: "#1C1D22" }}>{i + 1}</kbd>
            {thumb ? <span className="block h-14 w-24 [&>svg]:h-full [&>svg]:w-full" aria-hidden dangerouslySetInnerHTML={{ __html: thumb }} /> : <span className="h-14 w-24" aria-hidden />}
            <span className="line-clamp-2 text-center">{titleFor(c.node_id)}</span>
          </button>
        );
      })}
    </div>
  );
}
