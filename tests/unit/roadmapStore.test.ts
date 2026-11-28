import { describe, expect, it, vi } from "vitest";
import { EMPTY, fromOutline } from "@/board/roadmap";
import { roadmapKey, RoadmapStore, type KeyStore } from "@/board/roadmapStore";

const mem = (): KeyStore & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
};

describe("RoadmapStore", () => {
  it("starts from what was saved for this talk, else the given roadmap, else empty", () => {
    const s = mem();
    const r = fromOutline("Water", "Rain");
    s.setItem(roadmapKey("t1"), JSON.stringify(r));
    expect(new RoadmapStore(s, roadmapKey("t1")).get()).toEqual(r);
    expect(new RoadmapStore(s, roadmapKey("t2"), r).get()).toBe(r);
    expect(new RoadmapStore(null, "k").get()).toBe(EMPTY);
  });

  it("a broken or foreign saved value is ignored", () => {
    const s = mem();
    s.setItem("k", "{nope");
    expect(new RoadmapStore(s, "k").get()).toBe(EMPTY);
    s.setItem("k", JSON.stringify({ items: "x" }));
    expect(new RoadmapStore(s, "k").get()).toBe(EMPTY);
  });

  it("set saves and tells listeners; the same roadmap again does nothing; unsubscribe stops it", () => {
    const s = mem();
    const st = new RoadmapStore(s, "k");
    const fn = vi.fn();
    const off = st.subscribe(fn);
    const r = fromOutline("Water", "Rain");
    st.set(r);
    st.set(r);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(s.m.get("k")!)).toEqual(r);
    off();
    st.set(EMPTY);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("storage that refuses to save still keeps the roadmap for the page", () => {
    const st = new RoadmapStore({ getItem: () => null, setItem: () => { throw new Error("quota"); } }, "k");
    const r = fromOutline("Water", "Rain");
    st.set(r);
    expect(st.get()).toBe(r);
  });
});
