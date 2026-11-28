// Browser VAD (spec 4.2 pipeline head): energy gate with adaptive noise floor and hangover.
// Frames classified as silence are never sent to ASR, which keeps idle sockets closed (edge case 10).

export function rms(frame: Float32Array): number {
  let s = 0;
  for (const x of frame) s += x * x;
  return frame.length ? Math.sqrt(s / frame.length) : 0;
}

export function floatToInt16(frame: Float32Array): Int16Array {
  const out = new Int16Array(frame.length);
  for (let i = 0; i < frame.length; i++) {
    const v = Math.max(-1, Math.min(1, frame[i]!));
    out[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  return out;
}

export class EnergyVad {
  private floor = 0.005;
  private hang = 0;
  constructor(private readonly ratio = 3, private readonly hangoverFrames = 15, private readonly minLevel = 0.01) {}

  /** true = speech. Floor adapts slowly to room noise during silence. */
  push(frame: Float32Array): boolean {
    const level = rms(frame);
    const speech = level > Math.max(this.minLevel, this.floor * this.ratio);
    if (!speech) this.floor = this.floor * 0.95 + level * 0.05;
    if (speech) {
      this.hang = this.hangoverFrames;
      return true;
    }
    if (this.hang > 0) {
      this.hang -= 1;
      return true;
    }
    return false;
  }
}

/** Samples in one 20 ms frame at 16 kHz, what the VAD and Deepgram get. */
export const FRAME = 320;

/**
 * Mic audio at the device's rate as 16 kHz frames: each output sample is the mean of its share of the input (a box
 * filter, enough for speech), carried across chunks. At 16 kHz it passes samples through.
 */
export class Downsampler {
  private readonly step: number;
  private edge: number;
  private seen = 0;
  private sum = 0;
  private n = 0;
  private out = new Float32Array(FRAME);
  private o = 0;
  constructor(fromRate: number) {
    this.step = this.edge = fromRate / 16000;
  }

  push(x: Float32Array): Float32Array[] {
    const frames: Float32Array[] = [];
    for (const v of x) {
      this.sum += v;
      this.n++;
      if (++this.seen < this.edge - 1e-9) continue;
      this.out[this.o++] = this.sum / this.n;
      this.sum = this.n = 0;
      this.edge += this.step;
      if (this.o === FRAME) {
        frames.push(this.out);
        this.out = new Float32Array(FRAME);
        this.o = 0;
      }
    }
    return frames;
  }
}
