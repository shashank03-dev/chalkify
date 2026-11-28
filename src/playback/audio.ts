"use client";
// The voice of a recording on its own timeline: each segment's recorded audio (one MediaRecorder file per segment,
// written in slices across its chunks) decoded and placed at the time the segment started; silence between segments.
import type { Chunk, Header } from "./chunks";

export const AUDIO_RATE = 48_000;

/** The audio of every segment as one buffer, `durationMs` long; null when nothing was recorded or it can't be decoded. */
export async function timelineAudio(head: Header, chunks: Chunk[], decode: (b: ArrayBuffer) => Promise<AudioBuffer>, durationMs = head.durationMs): Promise<AudioBuffer | null> {
  const parts: { at: number; buf: AudioBuffer }[] = [];
  for (const s of head.segs) {
    const blobs = chunks.filter((c) => c.seg === s.seg && c.audio).map((c) => c.audio!);
    if (!blobs.length) continue;
    try {
      parts.push({ at: s.at, buf: await decode(await new Blob(blobs, { type: s.mime ?? "" }).arrayBuffer()) });
    } catch {
      // A segment whose sound can't be read plays silent; the others still play.
    }
  }
  if (!parts.length) return null;
  const rate = parts[0]!.buf.sampleRate;
  const out = new AudioBuffer({ length: Math.max(1, Math.ceil((durationMs / 1000) * rate)), numberOfChannels: 1, sampleRate: rate });
  const ch = out.getChannelData(0);
  for (const p of parts) {
    const src = p.buf.getChannelData(0), at = Math.round((p.at / 1000) * rate);
    ch.set(src.subarray(0, Math.max(0, Math.min(src.length, ch.length - at))), at);
  }
  return out;
}
