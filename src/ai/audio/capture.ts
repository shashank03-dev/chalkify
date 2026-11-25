"use client";
// Mic capture at 16 kHz mono via an AudioWorklet; frames go through the VAD to the session.
import { EnergyVad, floatToInt16 } from "./vad";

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

export async function startCapture(onFrame: (pcm: ArrayBuffer, isSpeech: boolean, raw: Float32Array) => void): Promise<Capture> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: false } });
  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioContext({ sampleRate: 16000 });
    const url = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" }));
    await ctx.audioWorklet.addModule(url);
    URL.revokeObjectURL(url);
    const src = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, "chalk-tap");
    const vad = new EnergyVad();
    node.port.onmessage = (e: MessageEvent<Float32Array>) => {
      const raw = e.data;
      onFrame(floatToInt16(raw).buffer as ArrayBuffer, vad.push(raw), raw);
    };
    src.connect(node);
    const open = ctx;
    return {
      stop() {
        node.port.onmessage = null;
        src.disconnect();
        node.disconnect();
        for (const t of stream.getTracks()) t.stop();
        void open.close();
      },
    };
  } catch (e) {
    // The mic is already open: release it (and the audio context), or the browser keeps recording after the error.
    for (const t of stream.getTracks()) t.stop();
    void ctx?.close();
    throw e;
  }
}
