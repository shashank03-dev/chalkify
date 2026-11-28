// How loud the teacher is, for the dock's particle waveform. Fed every mic frame (20 ms) and read by the renderer
// on its own clock, so nothing here goes through React. Levels are 0..1 against a gain that follows the room:
// a quiet mic and a loud one both fill the waveform.

export const LEVEL = {
  /** Columns of history the waveform shows, newest last (96 x 20 ms: about 2 s on screen). */
  columns: 96,
  /** Level smoothing: rises fast with a word, falls slower so it reads as speech, not flicker. */
  attack: 0.6,
  release: 0.15,
  /** The gain's reference follows the loudest recent frame down by this much per frame. */
  peakDecay: 0.995,
  /** Floor for that reference, so room hiss never fills the waveform. */
  minPeak: 0.02,
} as const;

/** Root mean square of one frame; 0 for an empty one. */
export function rms(frame: ArrayLike<number>): number {
  if (!frame.length) return 0;
  let sum = 0;
  for (let i = 0; i < frame.length; i++) sum += frame[i]! * frame[i]!;
  return Math.sqrt(sum / frame.length);
}

export class LevelMeter {
  /** Newest last; length LEVEL.columns. Read-only for renderers. */
  readonly history = new Float32Array(LEVEL.columns);
  private smooth = 0;
  private peak: number = LEVEL.minPeak;

  /** The current smoothed level, 0..1. */
  get level(): number {
    return this.smooth;
  }

  push(frame: ArrayLike<number>) {
    const r = rms(frame);
    this.peak = Math.max(r, this.peak * LEVEL.peakDecay, LEVEL.minPeak);
    const target = Math.min(1, r / this.peak);
    this.smooth += (target - this.smooth) * (target > this.smooth ? LEVEL.attack : LEVEL.release);
    this.history.copyWithin(0, 1);
    this.history[LEVEL.columns - 1] = this.smooth;
  }

  /** Back to silence (the mic stopped). */
  reset() {
    this.history.fill(0);
    this.smooth = 0;
    this.peak = LEVEL.minPeak;
  }
}
