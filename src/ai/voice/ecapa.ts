// Open-source production path: ECAPA-TDNN / TitaNet speaker embeddings + cosine scoring.
// The scoring and threshold logic is real; the embedding model is not bundled yet.
// TODO(Chalkify): run ECAPA-TDNN (SpeechBrain) or TitaNet via ONNX Runtime Web and return 192-d embeddings [src/ai/voice/ecapa.ts]
import { cosine } from "../gate/embed";

export interface SpeakerEmbedder {
  embed(pcm: Int16Array, sampleRate: number): Promise<number[]>;
}

/** Cosine in [-1,1] mapped to [0,1] so it is comparable with GATE.voiceThreshold. */
export function voiceScore(segment: number[], voiceprint: number[]): number {
  return (cosine(segment, voiceprint) + 1) / 2;
}

/** Average several enrollment chunk embeddings into one voiceprint. */
export function averageVoiceprint(chunks: number[][]): number[] {
  if (chunks.length === 0) return [];
  const dim = chunks[0]!.length;
  const out = new Array<number>(dim).fill(0);
  for (const c of chunks) for (let i = 0; i < dim; i++) out[i]! += c[i] ?? 0;
  return out.map((x) => x / chunks.length);
}

export function bestMatch(segment: number[], prints: Map<string, number[]>): { speakerId: string | null; score: number } {
  let best: { speakerId: string | null; score: number } = { speakerId: null, score: 0 };
  for (const [id, p] of prints) {
    const s = voiceScore(segment, p);
    if (s > best.score) best = { speakerId: id, score: s };
  }
  return best;
}
