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
