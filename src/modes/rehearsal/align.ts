// Presenter rehearsal alignment (spec 4.11): fuzzy match of live transcript to the script position.
// Handles skip-ahead and reordering (re-sync anywhere), and hands off to live mode when off-script.
import type { ComponentRef } from "@contracts/types";
import { tokens } from "../../library/registry";

export interface ScriptLine { id: string; text: string; diagram: ComponentRef | null }

export const ALIGN = {
  matchThreshold: 0.5, // share of the shorter side's content words that must match
  offScriptAfter: 2, // consecutive unmatched final segments before handing off to live mode
  fuzzyTokenRatio: 0.8,
  nextLineBonus: 0.15,
  distancePenalty: 0.02,
} as const;

function lev(a: string, b: string): number {
  if (a === b) return 0;
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

/** ASR-tolerant token equality: exact, or edit ratio >= 0.8 for words of 4+ letters. */
export function fuzzyEq(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 4 || b.length < 4) return false;
  return 1 - lev(a, b) / Math.max(a.length, b.length) >= ALIGN.fuzzyTokenRatio;
}

export function lineScore(lineText: string, spoken: string): number {
  const L = [...new Set(tokens(lineText))], S = [...new Set(tokens(spoken))];
  if (!L.length || !S.length) return 0;
  const matched = S.filter((s) => L.some((l) => fuzzyEq(l, s))).length;
  if (matched < Math.min(2, L.length, S.length)) return 0;
  return matched / Math.min(L.length, S.length);
}

export type AlignResult =
  | { kind: "aligned"; index: number; skipped: number; reordered: boolean; resynced: boolean; ghosts: number[] }
  | { kind: "hold"; index: number }
  | { kind: "off_script"; index: number };

/** Splits pasted text into script lines (one per non-empty line, long paragraphs split by sentence). */
export function parseScript(text: string, diagramFor: (line: string) => ComponentRef | null = () => null): ScriptLine[] {
  return text
    .split(/\n+/)
    .flatMap((p) => p.split(/(?<=[.!?])\s+(?=[A-Z])/))
    .map((s) => s.trim())
    .filter(Boolean)
    .map((t, i) => ({ id: `line_${i + 1}`, text: t, diagram: diagramFor(t) }));
}

export class ScriptAligner {
  index = -1;
  private misses = 0;
  private offScript = false;

  constructor(readonly lines: ScriptLine[]) {}

  get isOffScript(): boolean {
    return this.offScript;
  }

  /** Index of the next line (after `from`) that needs a diagram, or null. */
  nextDiagramIndex(from = this.index): number | null {
    for (let i = from + 1; i < this.lines.length; i++) if (this.lines[i].diagram) return i;
    return null;
  }

  /** Feed one final teacher segment. */
  onSpoken(text: string): AlignResult {
    let best = -1, bestScore = 0;
    this.lines.forEach((l, i) => {
      let s = lineScore(l.text, text);
      if (s <= 0) return;
      if (i === this.index + 1) s += ALIGN.nextLineBonus;
      s -= ALIGN.distancePenalty * Math.abs(i - (this.index + 1));
      if (s > bestScore) { bestScore = s; best = i; }
    });
    if (best < 0 || bestScore < ALIGN.matchThreshold) {
      this.misses++;
      if (this.misses >= ALIGN.offScriptAfter) this.offScript = true;
      return this.offScript ? { kind: "off_script", index: this.index } : { kind: "hold", index: this.index };
    }
    const prev = this.index;
    const resynced = this.offScript;
    this.misses = 0;
    this.offScript = false;
    this.index = best;
    const skipped = best > prev + 1 ? best - prev - 1 : 0;
    // Ghosts: this line's own diagram (again, in case the early one faded), and the next line's
    // diagram a beat early, while the teacher is still on the line before it.
    const ghosts = [best, best + 1].filter((i) => i < this.lines.length && !!this.lines[i].diagram);
    return { kind: "aligned", index: best, skipped, reordered: best < prev, resynced, ghosts };
  }
}
