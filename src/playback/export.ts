"use client";
// The MP4 download: every frame rebuilt from the recording (replay.ts) and drawn by the
// same renderer as in-app Playback (frame.ts), on the page (decided 2026-11-27), encoded with WebCodecs as H.264 1280x720 at 30 fps (Main 3.1,
// else Baseline; 600 kbps, Shashank's pick 2026-11-28: about 275 MB an hour, lines and words sharp, crayon fills a
// little smoother than on the board; a key frame every 2 s), with the voice as AAC (else Opus), muxed by Mediabunny.
import { AudioBufferSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output } from "mediabunny";
import type { Timed } from "./chunks";
import { FrameRenderer, type Fallback } from "./frame";
import { Replay } from "./replay";

export const VIDEO = { w: 1280, h: 720, fps: 30, bitrate: 600_000, keyFrameS: 2, main: "avc1.4d001f", baseline: "avc1.42001f", aac: "mp4a.40.2", audioBitrate: 128_000 } as const;

/** The WebM formats tried, in order, when MP4 can't be made: MediaRecorder on the frames as they play. */
export const WEBM_TYPES = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"] as const;
/** The first WebM format this browser records, or null. */
export const pickWebm = (supported: (t: string) => boolean) => WEBM_TYPES.find(supported) ?? null;

/** WebM through MediaRecorder: a canvas stream and a recorder that takes one of WEBM_TYPES. */
function webmSupport(): string | null {
  if (typeof MediaRecorder === "undefined" || typeof HTMLCanvasElement === "undefined" || !("captureStream" in HTMLCanvasElement.prototype)) return null;
  return pickWebm((t) => MediaRecorder.isTypeSupported(t));
}

export interface ExportSupport {
  /** The H.264 codec for the MP4, or null when it can't be made. */
  video: string | null;
  audio: "aac" | "opus" | null;
  /** The WebM format for the fallback, or null. */
  webm: string | null;
  /** Why there is no video at all (neither MP4 nor WebM). */
  why?: "no_video";
}

/** What this browser can export, checked at run time (never by browser name). */
export async function exportSupport(): Promise<ExportSupport> {
  const webm = webmSupport();
  if (typeof VideoEncoder === "undefined") return { video: null, audio: null, webm, ...(webm ? {} : { why: "no_video" as const }) };
  const v = async (codec: string) => (await VideoEncoder.isConfigSupported({ codec, width: VIDEO.w, height: VIDEO.h, bitrate: VIDEO.bitrate, framerate: VIDEO.fps })).supported;
  const video = (await v(VIDEO.main)) ? VIDEO.main : (await v(VIDEO.baseline)) ? VIDEO.baseline : null;
  const a = async (codec: string) => typeof AudioEncoder !== "undefined" && !!(await AudioEncoder.isConfigSupported({ codec, sampleRate: 48_000, numberOfChannels: 1, bitrate: VIDEO.audioBitrate })).supported;
  const audio = (await a(VIDEO.aac)) ? "aac" : (await a("opus")) ? "opus" : null;
  return video || webm ? { video, audio, webm } : { video: null, audio, webm, why: "no_video" };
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
  if (!support.video) throw new Error("no_h264");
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

/** Waits one frame's time (a timer, not requestAnimationFrame: that stops while the tab is in the background). */
const frameWait = () => new Promise<void>((ok) => setTimeout(ok, 1000 / VIDEO.fps));
const aborted = () => new DOMException("cancelled", "AbortError");

/**
 * The WebM fallback for a browser that can't make the MP4 (no WebCodecs or no H.264 encoder): the same frames, drawn
 * in real time onto a canvas and recorded with its voice by MediaRecorder. It takes as long as the talk.
 */
export async function exportWebm(o: ExportOptions & { mime: string }): Promise<ExportResult> {
  const t0 = performance.now();
  const canvas = document.createElement("canvas");
  canvas.width = VIDEO.w;
  canvas.height = VIDEO.h;
  const ctx = canvas.getContext("2d")!;
  const stream = canvas.captureStream(VIDEO.fps);
  const ac = o.audio ? new AudioContext() : null;
  const voice = ac && o.audio ? ac.createBufferSource() : null;
  if (ac && voice) {
    const out = ac.createMediaStreamDestination();
    voice.buffer = o.audio!;
    voice.connect(out);
    for (const track of out.stream.getAudioTracks()) stream.addTrack(track);
  }
  const rec = new MediaRecorder(stream, { mimeType: o.mime, videoBitsPerSecond: o.bitrate ?? VIDEO.bitrate });
  const parts: Blob[] = [];
  rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
  const stopped = new Promise<void>((ok) => { rec.onstop = () => ok(); });
  const replay = new Replay(o.events);
  const frame = new FrameRenderer({ startedAt: o.startedAt, background: o.background, ...(o.fallback ? { fallback: o.fallback } : {}) });
  const times: ExportTimes = { draw: 0, encode: 0, audio: 0 };
  let frames = 0;
  try {
    await frame.draw(ctx, replay.at(0), VIDEO.w, VIDEO.h);
    rec.start(1000);
    voice?.start();
    const start = performance.now();
    for (let t = 0; t < o.durationMs; t = performance.now() - start) {
      if (o.signal?.aborted) throw aborted();
      const a = performance.now();
      await frame.draw(ctx, replay.at(t), VIDEO.w, VIDEO.h);
      times.draw += performance.now() - a;
      frames++;
      o.onProgress?.(t / o.durationMs);
      await frameWait();
    }
    // The board as the talk ended, held for a moment so the last frame is in the file.
    await frame.draw(ctx, replay.at(o.durationMs), VIDEO.w, VIDEO.h);
    await new Promise<void>((ok) => setTimeout(ok, 300));
  } finally {
    if (rec.state !== "inactive") rec.stop();
    await stopped.catch(() => undefined);
    try { voice?.stop(); } catch { /* never started */ }
    void ac?.close();
    for (const track of stream.getTracks()) track.stop();
  }
  o.onProgress?.(1);
  return { blob: new Blob(parts, { type: "video/webm" }), video: o.mime, audio: voice ? "opus" : null, frames, looks: frame.cache.size, skipped: [...frame.skipped], ms: performance.now() - t0, times };
}

/** The video for a recording: the MP4 where this browser can make one, else the WebM fallback; "unsupported" when neither. */
export async function makeVideo(o: ExportOptions): Promise<ExportResult & { ext: "mp4" | "webm" }> {
  const s = await exportSupport();
  if (s.video) {
    try {
      return { ...(await exportVideo(o)), ext: "mp4" };
    } catch (e) {
      if ((e as Error).name === "AbortError" || !s.webm) throw e;
      console.error("MP4 export failed, making a WebM instead:", e);
    }
  }
  if (s.webm) return { ...(await exportWebm({ ...o, mime: s.webm })), ext: "webm" };
  throw new Error("unsupported");
}
