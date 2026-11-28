"use client";
// Mic capture at 16 kHz mono via an AudioWorklet; frames go through the VAD to the session.
import { Downsampler, EnergyVad, floatToInt16 } from "./vad";

const WORKLET = `
class Tap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(320); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) for (let i = 0; i < ch.length; i++) {
      this.buf[this.n++] = ch[i];
      if (this.n === 320) { this.port.postMessage(this.buf.slice(0)); this.n = 0; }
    }
    return true;
  }
}
registerProcessor("chalk-tap", Tap);`;

export interface Capture {
  stop(): void;
}

/**
 * The mic with no browser processing. The board plays no sound, so echo cancellation has nothing to cancel, and on
 * macOS turning it on starts the system's call voice processing, which changes the mic for every app (a screen
 * recorder like Screen Studio heard the voice much quieter once listening started). Deepgram takes raw audio and the
 * VAD adapts to the room by itself.
 */
export const MIC: MediaTrackConstraints = { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false };

/** `onStream`: the mic stream itself, for whoever also records it (Playback's audio, on the same stream). */
export async function startCapture(onFrame: (pcm: ArrayBuffer, isSpeech: boolean, raw: Float32Array) => void, onStream?: (s: MediaStream) => void): Promise<Capture> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: MIC });
  onStream?.(stream);
  let ctx: AudioContext | null = null;
  const open = async (rate?: number) => {
    ctx = rate ? new AudioContext({ sampleRate: rate }) : new AudioContext();
    const url = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" }));
    await ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    return ctx.createMediaStreamSource(stream);
  };
  try {
    let src: MediaStreamAudioSourceNode;
    try {
      src = await open(16000);
    } catch (e) {
      // Firefox may not connect a mic to a context at another rate ("different sample-rate"): run at the mic's own
      // rate and convert to 16 kHz here instead.
      if ((e as DOMException)?.name !== "NotSupportedError") throw e;
      void ctx!.close();
      src = await open();
    }
    const node = new AudioWorkletNode(ctx!, "chalk-tap");
    const vad = new EnergyVad(), down = new Downsampler(ctx!.sampleRate);
    node.port.onmessage = (e: MessageEvent<Float32Array>) => {
      for (const raw of down.push(e.data)) onFrame(floatToInt16(raw).buffer as ArrayBuffer, vad.push(raw), raw);
    };
    src.connect(node);
    const live = ctx!;
    return {
      stop() {
        node.port.onmessage = null;
        src.disconnect();
        node.disconnect();
        for (const t of stream.getTracks()) t.stop();
        void live.close();
      },
    };
  } catch (e) {
    // The mic is already open: release it (and the audio context), or the browser keeps recording after the error.
    for (const t of stream.getTracks()) t.stop();
    void (ctx as AudioContext | null)?.close();
    throw e;
  }
}
