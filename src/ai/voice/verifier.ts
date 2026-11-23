// Teacher-only voice (spec 4.4, A3). Every segment is checked against enrolled voiceprints.
// Prototype: Picovoice Eagle (./eagle.ts). Production path: open-source embeddings (./ecapa.ts).
import type { ServiceStatus } from "@contracts/types";
import type { AsrSegment } from "../asr/provider";

export const ENROLL_MIN_MS = 30_000;
export const ENROLL_MAX_MS = 60_000;

export interface VoiceMatch {
  speakerId: string | null; // best matching enrolled teacher
  score: number; // 0..1 for that teacher
}

export interface VoiceVerifier {
  readonly name: string;
  status(): ServiceStatus;
  /** Enroll 30-60 s of 16 kHz PCM for one teacher; returns an opaque voiceprint reference. */
  enroll(teacherId: string, pcm: Int16Array, sampleRate: number): Promise<string>;
  /** Score one segment's audio. null = verifier unavailable (ghost-only mode). */
  score(segment: AsrSegment, pcm: Int16Array | null): Promise<VoiceMatch | null>;
}

export function enrollmentDurationOk(samples: number, sampleRate: number): { ok: boolean; reason?: "too_short" | "too_long" } {
  const ms = (samples / sampleRate) * 1000;
  if (ms < ENROLL_MIN_MS) return { ok: false, reason: "too_short" };
  if (ms > ENROLL_MAX_MS) return { ok: false, reason: "too_long" };
  return { ok: true };
}

/** Demo verifier: returns the score carried by the scripted line. */
export class DemoVerifier implements VoiceVerifier {
  readonly name = "demo";
  constructor(private readonly defaultSpeaker: string, private down = false) {}
  status(): ServiceStatus {
    return this.down ? "down" : "ok";
  }
  setDown(v: boolean) {
    this.down = v;
  }
  async enroll(teacherId: string) {
    return `demo:${teacherId}`;
  }
  async score(segment: AsrSegment): Promise<VoiceMatch | null> {
    if (this.down) return null;
    const d = segment.demo;
    if (!d || d.voice === null) return null;
    return { speakerId: d.speakerId ?? this.defaultSpeaker, score: d.voice };
  }
}

/** Mic-check helper for the class start screen: RMS level and clipping of a buffer. */
export function micLevel(pcm: Float32Array): { rms: number; clipped: boolean; ok: boolean } {
  let sum = 0;
  let clipped = 0;
  for (const s of pcm) {
    sum += s * s;
    if (Math.abs(s) >= 0.99) clipped++;
  }
  const rms = pcm.length ? Math.sqrt(sum / pcm.length) : 0;
  const isClipped = pcm.length > 0 && clipped / pcm.length > 0.01;
  return { rms, clipped: isClipped, ok: rms > 0.01 && !isClipped };
}
