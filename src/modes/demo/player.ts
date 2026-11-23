// Demo mode player (spec 4.11): replays recorded transcript events into the real pipeline, no mic.
// R's pipeline consumes the emitted `transcript` events exactly like live ASR output.
import type { OrchestratorEvent } from "@contracts/types";
import type { DemoScript } from "./scripts";

export interface Timers {
  set(cb: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}
const realTimers: Timers = { set: (cb, ms) => setTimeout(cb, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

export interface DemoPlayback { stop(): void; readonly done: Promise<void> }

/** Emits each event at its recorded time (scaled by `speed`). Stop cancels everything still pending. */
export function playDemo(script: DemoScript, emit: (ev: OrchestratorEvent) => void, opts: { speed?: number; timers?: Timers } = {}): DemoPlayback {
  const speed = opts.speed && opts.speed > 0 ? opts.speed : 1;
  const timers = opts.timers ?? realTimers;
  const handles: unknown[] = [];
  let finish!: () => void;
  const done = new Promise<void>((r) => (finish = r));
  const events = [...script.events].sort((a, b) => a.at_ms - b.at_ms);
  if (!events.length) finish();
  let left = events.length;
  for (const e of events) {
    handles.push(timers.set(() => {
      // Segments are released when they end, like a real ASR final.
      emit({ type: "transcript", segment: e.segment });
      if (--left === 0) finish();
    }, (e.segment.t_end - (events[0]?.at_ms ?? 0)) / speed));
  }
  return { stop: () => { handles.forEach((h) => timers.clear(h)); finish(); }, done };
}
