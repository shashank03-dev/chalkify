// What was taught, kept per talk: lines the board drew for, capped; summed up for the home page.
import { describe, expect, it } from "vitest";
import { LOG, LOG_KEY, logActivity, readLog, summarize } from "@/board/talkLog";
import { talkMeta } from "@/account/talkSync";
import type { Activity } from "@/board/session";

const store = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
const act = (said: string, did: Activity["did"]): Activity => ({ id: 1, said, did });

describe("talk log", () => {
  it("keeps lines the board drew or built on for, with what it drew; not camera moves, undos or misses", () => {
    const s = store();
    expect(logActivity(s, "t", act("  the water cycle  ", [{ k: "drew", what: "water cycle" }, { k: "camera" }]), 1000)).toBe(true);
    expect(logActivity(s, "t", act("zoom in", [{ k: "zoomed", what: "sun" }]), 2000)).toBe(false);
    expect(logActivity(s, "t", act("undo", [{ k: "undid" }]), 3000)).toBe(false);
    expect(logActivity(s, "t", act("rain falls", [{ k: "added", what: "rain" }, { k: "connected", what: "cloud to sea" }]), 4000)).toBe(true);
    expect(readLog(s.m.get(LOG_KEY("t")))).toEqual([
      { at: 1000, said: "the water cycle", drew: ["water cycle"] },
      { at: 4000, said: "rain falls", drew: ["rain", "cloud to sea"] },
    ]);
  });

  it("caps lines, words said and names, oldest dropped", () => {
    const s = store();
    for (let i = 0; i < LOG.entries + 5; i++) logActivity(s, "t", act(`line ${i} ${"x".repeat(LOG.said)}`, [{ k: "drew", what: "y".repeat(200) }]), i);
    const log = readLog(s.m.get(LOG_KEY("t")));
    expect(log).toHaveLength(LOG.entries);
    expect(log[0]!.at).toBe(5);
    expect(log[0]!.said).toHaveLength(LOG.said);
    expect(log[0]!.drew[0]).toHaveLength(LOG.what);
  });

  it("storage failing, or a broken log, never stops the talk", () => {
    const full = { getItem: () => null, setItem: () => { throw new Error("full"); } };
    expect(logActivity(full, "t", act("x", [{ k: "drew", what: "sun" }]), 1)).toBe(false);
    expect(readLog("{broken")).toEqual([]);
    expect(readLog("{}")).toEqual([]);
    expect(readLog(null)).toEqual([]);
    expect(readLog(JSON.stringify([{ at: 1, said: "ok", drew: [] }, { at: "x" }, null]))).toEqual([{ at: 1, said: "ok", drew: [] }]);
  });

  it("sums a talk up: topics covered (not still to do), things drawn, the first one", () => {
    const road = JSON.stringify({ title: "", items: [{ title: "Evaporation", state: "done" }, { title: "Rain", state: "now" }, { title: "Snow", state: "todo" }] });
    const log = JSON.stringify([{ at: 1, said: "a", drew: ["sun", "sea"] }, { at: 2, said: "b", drew: ["cloud"] }]);
    expect(summarize(road, log)).toEqual({ topics: ["Evaporation", "Rain"], drawn: 3, first: "sun" });
    expect(summarize(null, null)).toEqual({ topics: [], drawn: 0, first: null });
    expect(summarize("{broken", "[]")).toEqual({ topics: [], drawn: 0, first: null });
    expect(summarize(JSON.stringify({ items: [{ state: "done" }] }), null).topics).toEqual([]);
  });

  it("a talk given with no prep is named by what it covered, else what it drew first", () => {
    const log = JSON.stringify([{ at: 1, said: "a", drew: ["volcano"] }]);
    expect(talkMeta("t", { [LOG_KEY("t")]: log })).toEqual({ title: "volcano", kind: "board" });
    const road = JSON.stringify({ title: "", items: [{ title: "Magma", state: "done" }] });
    expect(talkMeta("t", { "chalkify:roadmap:t": road, [LOG_KEY("t")]: log })).toEqual({ title: "Magma", kind: "lesson" });
  });
});
