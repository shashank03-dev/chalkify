"use client";
// The MP4 download (playback skill rules 6 to 8): every frame rebuilt from the recording (replay.ts) and drawn by the
// same renderer as in-app Playback (frame.ts), on the page (decided 2026-11-27), encoded with WebCodecs as H.264 1280x720 at 30 fps (Main 3.1,
// else Baseline; 600 kbps, Shashank's pick 2026-11-28: about 275 MB an hour, lines and words sharp, crayon fills a
// little smoother than on the board; a key frame every 2 s), with the voice as AAC (else Opus), muxed by Mediabunny.
import { AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output } from "mediabunny";
import type { Timed } from "./chunks";
import { FrameRenderer, type Fallback } from "./frame";
import { Replay } from "./replay";

export const VIDEO = { w: 1280, h: 720, fps: 30, bitrate: 600_000, keyFrameS: 2, main: "avc1.4d001f", baseline: "avc1.42001f", aac: "mp4a.40.2", audioBitrate: 128_000 } as const;

/** What this browser can export, checked at run time (never by browser name). */
export async function exportSupport(): Promise<{ video: string | null; audio: "aac" | "opus" | null; why?: string }> {
  if (typeof VideoEncoder === "undefined") return { video: null, audio: null, why: "no_video_encoder" };
  const v = async (codec: string) => (await VideoEncoder.isConfigSupported({ codec, width: VIDEO.w, height: VIDEO.h, bitrate: VIDEO.bitrate, framerate: VIDEO.fps })).supported;
  const video = (await v(VIDEO.main)) ? VIDEO.main : (await v(VIDEO.baseline)) ? VIDEO.baseline : null;
  const a = async (codec: string) => typeof AudioEncoder !== "undefined" && !!(await AudioEncoder.isConfigSupported({ codec, sampleRate: 48_000, numberOfChannels: 1, bitrate: VIDEO.audioBitrate })).supported;
  const audio = (await a(VIDEO.aac)) ? "aac" : (await a("opus")) ? "opus" : null;
  return video ? { video, audio } : { video: null, audio, why: "no_h264" };
}

export interface ExportOptions {
  events: Timed[];
  /** When the recording started (epoch ms): drawings' appear_at are in epoch ms. */
  startedAt: number;
  durationMs: number;
  /** The voice, already placed on the recording's timeline (audio.ts), or none. */
  audio?: AudioBuffer | null;
  /** The board's paper colour. */
  background: string;
  /** tldraw's own SVG for shapes Chalkify doesn't draw (the teacher's ink). */
  fallback?: Fallback;
  onProgress?: (done: number) => void;
  signal?: AbortSignal;
  /** Frames to export, for a quick check (default: all). */
  frames?: number;
  /** Video bits per second and seconds between key frames (default VIDEO's), for measuring size against quality. */
  bitrate?: number;
  keyFrameS?: number;
}

/** Where the time went, in ms: drawing frames (rasterising looks included), encoding video, audio. */
export interface ExportTimes { draw: number; encode: number; audio: number }
export interface ExportResult { blob: Blob; video: string; audio: string | null; frames: number; looks: number; skipped: string[]; ms: number; times: ExportTimes }

/** Lets the page breathe between frames (it runs on the page, not in a worker). */
const breathe = () => new Promise<void>((ok) => setTimeout(ok, 0));

export async function exportVideo(o: ExportOptions): Promise<ExportResult> {
  const t0 = performance.now();
  const support = await exportSupport();
  if (!support.video) throw new Error(support.why);
  const canvas = new OffscreenCanvas(VIDEO.w, VIDEO.h);
  const ctx = canvas.getContext("2d")!;
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target });
  const video = new CanvasSource(canvas, { codec: "avc", fullCodecString: support.video, bitrate: o.bitrate ?? VIDEO.bitrate, keyFrameInterval: o.keyFrameS ?? VIDEO.keyFrameS, latencyMode: "quality" });
  output.addVideoTrack(video, { frameRate: VIDEO.fps });
  const audioCodec = o.audio && support.audio ? support.audio : null;
  const sound = audioCodec ? new AudioBufferSource({ codec: audioCodec, bitrate: VIDEO.audioBitrate }) : null;
  if (sound) output.addAudioTrack(sound);
  await output.start();

  const replay = new Replay(o.events);
  const frame = new FrameRenderer({ startedAt: o.startedAt, background: o.background, ...(o.fallback ? { fallback: o.fallback } : {}) });
  const total = o.frames ?? Math.ceil((o.durationMs / 1000) * VIDEO.fps);
  const times: ExportTimes = { draw: 0, encode: 0, audio: 0 };
  const timed = async <T>(k: keyof ExportTimes, fn: () => Promise<T>): Promise<T> => { const a = performance.now(); try { return await fn(); } finally { times[k] += performance.now() - a; } };
  let audioAt = 0; // seconds of audio handed to the muxer so far
  const second = (from: number) => {
    const a = o.audio!, rate = a.sampleRate, start = Math.round(from * rate), n = Math.min(rate, a.length - start);
    const b = new AudioBuffer({ length: Math.max(1, n), numberOfChannels: a.numberOfChannels, sampleRate: rate });
    for (let c = 0; c < a.numberOfChannels; c++) b.copyToChannel(a.getChannelData(c).subarray(start, start + n), c);
    return b;
  };
  try {
    for (let i = 0; i < total; i++) {
      if (o.signal?.aborted) throw new DOMException("cancelled", "AbortError");
      const t = (i * 1000) / VIDEO.fps;
      await timed("draw", () => frame.draw(ctx, replay.at(t), VIDEO.w, VIDEO.h));
      await timed("encode", () => video.add(t / 1000, 1 / VIDEO.fps));
      // The voice, a second at a time, kept just ahead of the pictures.
      while (sound && audioAt * 1000 <= t + 1000 && audioAt * o.audio!.sampleRate < o.audio!.length) {
        await timed("audio", () => sound.add(second(audioAt)));
        audioAt += 1;
      }
      if (i % VIDEO.fps === 0) {
        o.onProgress?.(i / total);
        await breathe();
      }
    }
    await timed("encode", () => output.finalize());
  } catch (e) {
    await output.cancel();
    throw e;
  }
  o.onProgress?.(1);
  return { blob: new Blob([target.buffer!], { type: "video/mp4" }), video: support.video, audio: audioCodec, frames: total, looks: frame.cache.size, skipped: [...frame.skipped], ms: performance.now() - t0, times };
}
