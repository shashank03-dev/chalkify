import { describe, expect, it, vi } from "vitest";
import { canLock, lockLandscape, releaseLandscape, wantsLandscape } from "@/board/orientation";

const android = (o: { full?: "ok" | "no"; lock?: "ok" | "no" } = {}) => {
  const d = { fullscreenElement: null as Element | null, documentElement: { requestFullscreen: vi.fn(async () => { if (o.full === "no") throw new Error("denied"); d.fullscreenElement = {} as Element; }) }, exitFullscreen: vi.fn(async () => { d.fullscreenElement = null; }) };
  const s = { lock: vi.fn(async () => { if (o.lock === "no") throw new Error("NotSupported"); }), unlock: vi.fn() };
  return { d, s };
};
const iphone = { documentElement: {} };

describe("landscape on phones", () => {
  it("asks only a phone held upright; never a tablet, a laptop or a phone already sideways", () => {
    expect(wantsLandscape({ w: 390, h: 844 }, true)).toBe(true);
    expect(wantsLandscape({ w: 844, h: 390 }, true)).toBe(false);
    expect(wantsLandscape({ w: 820, h: 1180 }, true)).toBe(false); // iPad
    expect(wantsLandscape({ w: 390, h: 844 }, false)).toBe(false); // a narrow desktop window
  });

  it("Android: fullscreen then landscape, from a tap; iPhone can't", async () => {
    const { d, s } = android();
    expect(canLock(d, s)).toBe(true);
    expect(await lockLandscape(d, s)).toBe(true);
    expect(d.documentElement.requestFullscreen).toHaveBeenCalledWith({ navigationUI: "hide" });
    expect(s.lock).toHaveBeenCalledWith("landscape");
    expect(canLock(iphone, undefined)).toBe(false);
    expect(await lockLandscape(iphone, undefined)).toBe(false);
  });

  it("a refused lock leaves fullscreen again; a refused fullscreen never tries to lock", async () => {
    const a = android({ lock: "no" });
    expect(await lockLandscape(a.d, a.s)).toBe(false);
    expect([a.d.exitFullscreen.mock.calls.length, a.d.fullscreenElement]).toEqual([1, null]);
    const b = android({ full: "no" });
    expect(await lockLandscape(b.d, b.s)).toBe(false);
    expect([b.s.lock.mock.calls.length, b.d.exitFullscreen.mock.calls.length]).toEqual([0, 0]);
  });

  it("leaving lets go: unlocked, out of fullscreen; never throws, locked or not", async () => {
    const { d, s } = android();
    await lockLandscape(d, s);
    await releaseLandscape(d, s);
    expect([s.unlock.mock.calls.length, d.fullscreenElement]).toEqual([1, null]);
    await expect(releaseLandscape(iphone, { unlock: () => { throw new Error("not locked"); } })).resolves.toBeUndefined();
    await expect(releaseLandscape(iphone, undefined)).resolves.toBeUndefined();
    // Leaving fullscreen itself refused (already left by the system): still quiet, both ways in.
    const stuck = { fullscreenElement: {} as Element, documentElement: { requestFullscreen: async () => {} }, exitFullscreen: async () => { throw new Error("not fullscreen"); } };
    await expect(releaseLandscape(stuck, undefined)).resolves.toBeUndefined();
    expect(await lockLandscape(stuck, { lock: async () => { throw new Error("no"); } })).toBe(false);
  });
});
