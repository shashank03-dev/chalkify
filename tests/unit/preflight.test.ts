import { describe, expect, it, vi } from "vitest";
import { preflightRoomId, runPreflight, summarize, type PreflightDeps } from "@/modes/preflight/checks";
import { DEFAULT_PROJECTOR, safeFrameFor } from "@/canvas/safeFrame";
import { node } from "./fixtures";

const NOW = 1_700_000_000_000;
function deps(over: Partial<PreflightDeps> = {}): PreflightDeps {
  return {
    lectureId: "lec1",
    voiceThreshold: 0.7,
    measureMicSnrDb: async () => 30,
    scoreVoice10s: async () => 0.9,
    asrRoundTrip: async (k) => ({ ok: true, heardKeyterms: k }),
    measureLatency: async () => ({ gateMs: 150, plannerFirstActionMs: 600 }),
    safeFrame: async () => safeFrameFor(DEFAULT_PROJECTOR, { x: 0, y: 0, zoom: 1 }),
    syncRoundTrip: async () => true,
    sessionExpiresAt: async () => NOW + 3 * 3600_000,
    classEndsAt: NOW + 3600_000,
    topicMap: { lecture_id: "lec1", subject: "physics", grade: 9, nodes: [node()] },
    degradeModeFor: (s) => `mode:${s}`,
    ...over,
  };
}

describe("F4 preflight", () => {
  it("all green when everything passes, in the spec order", async () => {
    const r = await runPreflight(deps());
    expect(r.map((x) => x.id)).toEqual(["mic", "voice", "asr", "latency", "layout", "sync", "session", "cache"]);
    expect(r.every((x) => x.status === "pass")).toBe(true);
    expect(summarize(r)).toEqual({ color: "green", warnOnGoLive: false });
  });
  it("fails with a one-line fix for each failing check", async () => {
    const r = await runPreflight(deps({ measureMicSnrDb: async () => 8, scoreVoice10s: async () => 0.4, measureLatency: async () => ({ gateMs: 800, plannerFirstActionMs: 600 }), asrRoundTrip: async () => ({ ok: true, heardKeyterms: [] }) }));
    const byId = Object.fromEntries(r.map((x) => [x.id, x]));
    expect(byId.mic).toMatchObject({ status: "fail", fixKey: "preflight.fix.mic" });
    expect(byId.voice).toMatchObject({ status: "fail", fixKey: "preflight.fix.voice" });
    expect(byId.asr).toMatchObject({ status: "fail", fixKey: "preflight.fix.keyterms" });
    expect(byId.latency.status).toBe("fail");
    expect(summarize(r)).toEqual({ color: "red", warnOnGoLive: true });
  });
  it("flags a session token that expires before the class ends", async () => {
    const r = await runPreflight(deps({ sessionExpiresAt: async () => NOW + 30 * 60_000 }));
    const s = r.find((x) => x.id === "session")!;
    expect(s).toMatchObject({ status: "fail", fixKey: "preflight.fix.session", detail: { expiresBeforeClassEnds: true, minutesLeftAfterClass: -30 } });
  });
  it("reports unknown plus the degradation mode when a check cannot run", async () => {
    const r = await runPreflight(deps({ asrRoundTrip: () => Promise.reject(new Error("down")), syncRoundTrip: () => new Promise(() => {}), measureMicSnrDb: () => Promise.reject(new Error("no mic")) }), undefined, 50);
    const byId = Object.fromEntries(r.map((x) => [x.id, x]));
    expect(byId.asr).toMatchObject({ status: "unknown", degradeMode: "mode:asr" });
    expect(byId.sync).toMatchObject({ status: "unknown", degradeMode: "mode:sync" });
    expect(byId.mic).toMatchObject({ status: "unknown", degradeMode: null });
    expect(summarize(r.filter((x) => x.status !== "fail")).color).toBe("amber");
  });
  it("asr fail when the round trip fails; cache fail for unknown components; no topic map is fine", async () => {
    const r = await runPreflight(deps({ asrRoundTrip: async () => ({ ok: false, heardKeyterms: [] }), topicMap: { lecture_id: "l", subject: "maths", grade: 7, nodes: [node({ candidate: { component: "cmp_gone", version: "1.0.0", params: {} } })] } }));
    expect(r.find((x) => x.id === "asr")!.fixKey).toBe("preflight.fix.asr");
    expect(r.find((x) => x.id === "cache")!.detail).toEqual({ missing: 1 });
    const n = await runPreflight(deps({ topicMap: null }));
    expect(n.every((x) => x.status === "pass")).toBe(true);
  });
  it("layout fails on a degenerate safe frame; sync fails when the viewer gets nothing", async () => {
    const r = await runPreflight(deps({ safeFrame: async () => ({ x: 0, y: 0, w: 10, h: 10, minFontPx: 28 }), syncRoundTrip: async () => false }));
    expect(r.find((x) => x.id === "layout")!.status).toBe("fail");
    expect(r.find((x) => x.id === "sync")!.status).toBe("fail");
  });
  it("never touches the live lecture room", async () => {
    const sync = vi.fn(async () => true);
    await runPreflight(deps({ syncRoundTrip: sync }));
    expect(sync).toHaveBeenCalledWith("lec1:preflight");
    expect(preflightRoomId("lec1")).not.toBe("lec1");
  });
  it("streams progress", async () => {
    const seen: string[] = [];
    await runPreflight(deps(), (r) => seen.push(r.id));
    expect(seen).toHaveLength(8);
  });
});
