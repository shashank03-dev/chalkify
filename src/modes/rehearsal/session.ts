// Rehearsal session: pre-loads every diagram, follows the teacher through OrchestratorEvents,
// emits ghosts early, and hands off to normal live mode when off-script (edge case 11).
import type { Ghost, OrchestratorEvent } from "@contracts/types";
import { newId } from "../../ai/log";
import { routeSegment } from "../../ai/confusion/routing";
import { renderComponentSvg } from "../../library/registry";
import { ScriptAligner, type AlignResult, type ScriptLine } from "./align";

export interface PreloadReport { ready: number; failed: string[]; cache: Map<string, string> }

/** Pre-renders every diagram the script needs. Failed refs are reported, not thrown. */
export function preloadDiagrams(lines: ScriptLine[]): PreloadReport {
  const cache = new Map<string, string>();
  const failed: string[] = [];
  for (const l of lines) {
    if (!l.diagram) continue;
    let svg: string | null = null;
    try { svg = renderComponentSvg(l.diagram); } catch { svg = null; }
    if (svg) cache.set(l.id, svg);
    else failed.push(l.id);
  }
  return { ready: cache.size, failed, cache };
}

export interface RehearsalCallbacks {
  onLine(index: number, r: AlignResult): void;
  onGhost(g: Ghost): void;
  /** Off-script: normal live mode takes over until the teacher is back on the script. */
  onHandoff(live: boolean): void;
}

export class RehearsalSession {
  readonly aligner: ScriptAligner;
  readonly preload: PreloadReport;
  private ghosted = new Set<string>();
  private live = false;

  constructor(lines: ScriptLine[], private cb: RehearsalCallbacks, private now: () => number = Date.now) {
    this.aligner = new ScriptAligner(lines);
    this.preload = preloadDiagrams(lines);
  }

  get handedOff(): boolean {
    return this.live;
  }

  handle(ev: OrchestratorEvent): void {
    if (ev.type !== "transcript") return;
    if (routeSegment(ev.segment).kind !== "teacher") return;
    const r = this.aligner.onSpoken(ev.segment.text);
    if (r.kind === "off_script") {
      if (!this.live) { this.live = true; this.cb.onHandoff(true); }
      return;
    }
    if (r.kind === "hold") return;
    if (this.live) { this.live = false; this.cb.onHandoff(false); }
    this.cb.onLine(r.index, r);
    for (const i of r.ghosts) {
      // Once early (line before) and once on its own line: a ghost fades after 4 s, so it may need to come back.
      const key = `${i}:${i === r.index ? "own" : "early"}`;
      const line = this.aligner.lines[i];
      if (this.ghosted.has(key) || !this.preload.cache.has(line.id)) continue;
      this.ghosted.add(key);
      this.cb.onGhost({
        id: newId("ghost"),
        action: { type: "create", shape_id: newId("shape"), ref: line.diagram, segment_id: ev.segment.id },
        confidence: 1,
        candidates: [],
        created_at: this.now(),
        kind: "rehearsal",
      });
    }
  }
}
