import { describe, expect, it, vi } from "vitest";
import { playLines } from "@/demo/sampleTalk";

describe("playing lines", () => {
  it("says the first line at once, each next one a gap later, and is done with the last; stopping ends it", () => {
    vi.useFakeTimers();
    try {
      const said: string[] = [], done = vi.fn();
      const timers = { setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms), clearTimeout: (t: unknown) => clearTimeout(t as number) };
      playLines(["a", "b", "c"], (x) => said.push(x), done, timers, 1000);
      expect(said).toEqual(["a"]);
      vi.advanceTimersByTime(1000);
      expect(said).toEqual(["a", "b"]);
      vi.advanceTimersByTime(1000);
      expect(said).toEqual(["a", "b", "c"]);
      expect(done).toHaveBeenCalledOnce();

      const later: string[] = [];
      const stop = playLines(["x", "y"], (x) => later.push(x), done, timers, 1000);
      stop();
      vi.advanceTimersByTime(5000);
      expect(later).toEqual(["x"]);
      expect(done).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
});
