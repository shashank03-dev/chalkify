// ASR provider seam (spec 3). Deepgram Nova-3 today; Sarvam or AssemblyAI can implement this later.
import type { ServiceStatus } from "@contracts/types";

export interface AsrSegment {
  text: string;
  isFinal: boolean;
  /** ms since lecture start */
  start: number;
  end: number;
  confidence: number;
  language: string;
  /** Scripted demo only: the speaker and voice score the demo verifier reports for this line. */
  demo?: { speakerId: string | null; voice: number | null; overlap?: boolean };
}

export interface AsrOpenOptions {
  keyterms: string[]; // briefing keyterms (Deepgram `keyterm`)
  endpointingMs: number; // end-of-sentence silence allowance, adapted to speaking rate
  onSegment: (s: AsrSegment) => void;
  onStatus: (s: ServiceStatus) => void;
}

export interface AsrProvider {
  readonly name: string;
  readonly isOpen: boolean;
  open(o: AsrOpenOptions): Promise<void>;
  /** 16 kHz mono linear16 PCM. Frames sent while closed are dropped (idle path). */
  send(frame: ArrayBuffer): void;
  close(): void;
}

/** Deepgram limits keyterm prompting; keep the most useful, de-duplicated, under the token budget. */
export function selectKeyterms(terms: string[], max = 100): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of terms) {
    const k = t.trim();
    if (!k || k.length > 60 || seen.has(k.toLowerCase())) continue;
    seen.add(k.toLowerCase());
    out.push(k);
    if (out.length >= max) break;
  }
  return out;
}
