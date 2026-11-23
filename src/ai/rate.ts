// Slow / fast speakers (edge case 14): adapt the context window and end-of-sentence silence to speaking rate.
import { GATE } from "@/config/gate";
import { wordCount } from "./gate/text";

export const NOMINAL_WPS = 2.5; // ~150 wpm classroom pace

export class SpeakingRate {
  private wps = NOMINAL_WPS;
  private samples = 0;

  add(text: string, durationMs: number) {
    const words = wordCount(text);
    if (durationMs < 500 || words === 0) return; // too short to judge
    const rate = Math.min(8, words / (durationMs / 1000));
    this.samples += 1;
    const alpha = this.samples < 3 ? 0.5 : 0.2; // settle quickly, then smooth
    this.wps = this.wps * (1 - alpha) + rate * alpha;
  }

  wordsPerSecond() {
    return this.wps;
  }

  /** Same number of words as 20 s at nominal pace, clamped to 12-30 s. */
  contextWindowMs() {
    return clamp(GATE.contextWindowMs * (NOMINAL_WPS / this.wps), 12_000, 30_000);
  }

  /** Slow speakers pause longer mid-sentence; give them more silence before a final. */
  endpointingMs() {
    return clamp(300 * (NOMINAL_WPS / this.wps), 200, 700);
  }
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
