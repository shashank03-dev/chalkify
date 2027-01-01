// Playback recording: the timeline, chunks, the audio, and every way
// recording can stop without stopping the talk.
import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it, vi } from "vitest";
import { done, IdbChunks, MemoryChunks, type Chunk } from "@/playback/chunks";
import { AUDIO_TYPES, pickAudioType, RECORD, Recorder, type AudioStart, type RecNotice } from "@/playback/recorder";
import { snapshotOf, tapEditor, type TapEditor } from "@/playback/tap";

function fakeClock(start = 1_000_000) {
  let now = start;
  const timers = new Map<number, { at: number; fn: () => void }>();
  let id = 0;
  const clock = {
    now: () => now,
    setTimeout: (fn: () => void, ms: number) => { timers.set(++id, { at: now + ms, fn }); return id; },
    clearTimeout: (t: unknown) => void timers.delete(t as number),
  };
  const advance = async (ms: number) => {
    const end = now + ms;
    for (;;) {
      const next = [...timers.entries()].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > end) break;
      timers.delete(next[0]);
      now = next[1].at;
      next[1].fn();
      for (let i = 0; i < 20; i++) await Promise.resolve();
    }
    now = end;
  };
  return { clock, advance, set: (t: number) => (now = t) };
}

const mic = (): AudioStart & { stopped: number; push?: (b: Blob) => void } => {
  const f = ((onData: (b: Blob) => void) => { f.push = onData; return { mime: "audio/webm;codecs=opus", stop: () => void f.stopped++ }; }) as AudioStart & { stopped: number; push?: (b: Blob) => void };
  f.stopped = 0;
  return f;
};
function rig(o: { estimate?: () => Promise<{ quota?: number; usage?: number }>; audio?: AudioStart | null; store?: MemoryChunks } = {}) {
  const c = fakeClock();
  const store = o.store ?? new MemoryChunks();
  const said: RecNotice[] = [];
  const audio = (o.audio === undefined ? mic() : o.audio) as ReturnType<typeof mic> | null;
  const r = new Recorder({ clock: c.clock, store, ...(o.estimate ? { estimate: o.estimate } : {}), ...(audio ? { audio } : {}), say: (n) => said.push(n) });
  return { r, store, said, audio, ...c };
}
const snap = () => ({ records: [], page: "page:1" });

describe("Recorder", () => {
  it("stopping waits for the audio's last slice before the final write, so the end of the voice is kept", async () => {
    const x = rig({ audio: ((onData: (b: Blob) => void) => ({ mime: "audio/webm", stop: () => new Promise<void>((ok) => setTimeout(() => { onData(new Blob(["last"])); ok(); }, 5)) })) as AudioStart });
    await x.r.start("talk", snap);
    await x.r.stop();
    const last = x.store.all.at(-1)!;
    expect(new TextDecoder().decode(last.audio as ArrayBuffer)).toBe("last");
  });

  it("starts with a snapshot, time-stamps every event in ms since the start, and writes a chunk every 5 s with the audio of that time", async () => {
    const x = rig();
    expect(await x.r.start("talk", snap)).toBe(true);
    expect(x.r.recording).toBe(true);
    await x.advance(1200);
    x.r.event({ k: "line", text: "Hello." });
    x.audio!.push!(new Blob(["a"]));
    await x.advance(RECORD.chunkMs - 1200);
    expect(x.store.all).toHaveLength(1);
    const c = x.store.all[0]!;
    expect(c.events).toEqual([{ t: 0, k: "snapshot", records: [], page: "page:1" }, { t: 1200, k: "line", text: "Hello." }]);
    // Bytes, not a Blob (WebKit can't store a Blob in IndexedDB in a private window); the format is in the header.
    expect(c.audio).toBeInstanceOf(ArrayBuffer);
    expect(new TextDecoder().decode(c.audio as ArrayBuffer)).toBe("a");
    expect(await x.store.header("talk")).toMatchObject({ startedAt: 1_000_000, durationMs: RECORD.chunkMs, segs: [{ seg: 0, at: 0, mime: "audio/webm;codecs=opus" }] });
    await x.advance(RECORD.chunkMs);
    expect(x.store.all.map((k) => k.seq)).toEqual([0, 1]);
    expect(x.store.all[1]!.audio).toBeUndefined();
    expect(await x.r.start("talk", snap)).toBe(true); // already recording
  });

  it("the camera at most 30 times a second while it moves, always ending where it came to rest", async () => {
    const x = rig();
    await x.r.start("talk", snap);
    for (let i = 0; i < 10; i++) { x.r.event({ k: "camera", x: i }); await x.advance(10); }
    await x.advance(RECORD.chunkMs);
    const cams = x.store.all.flatMap((c) => c.events).filter((e) => e.k === "camera");
    expect(cams[0]!.x).toBe(0);
    expect(cams.at(-1)!.x).toBe(9); // where it came to rest
    expect(cams.length).toBeLessThan(10);
    for (let i = 1; i < cams.length; i++) expect(cams[i]!.t - cams[i - 1]!.t).toBeGreaterThanOrEqual(30);
  });

  it("events while not recording are dropped; a pause writes what is left; starting again is a new segment of the same recording", async () => {
    const x = rig();
    x.r.event({ k: "line", text: "ignored" });
    await x.r.start("talk", snap);
    x.r.event({ k: "line", text: "one" });
    x.r.event({ k: "camera", x: 1 });
    await x.advance(500);
    x.r.event({ k: "camera", x: 2 }); // still pending when the mic stops: kept
    await x.r.stop();
    expect(x.r.recording).toBe(false);
    expect(x.audio!.stopped).toBeGreaterThan(0);
    await x.r.stop(); // twice: nothing more
    await x.advance(60_000);
    expect(await x.r.start("talk", snap)).toBe(true);
    const h = (await x.store.header("talk"))!;
    expect(h.segs).toEqual([{ seg: 0, at: 0, mime: "audio/webm;codecs=opus" }, { seg: 1, at: 60_500, mime: "audio/webm;codecs=opus" }]);
    await x.r.stop();
    expect((await x.store.chunks("talk")).flatMap((c) => c.events.map((e) => e.text ?? e.x ?? e.k))).toEqual(["snapshot", "one", 1, 2, "snapshot"]);
  });

  it("a reload mid-talk keeps what was recorded and carries on with the same recording", async () => {
    const store = new MemoryChunks();
    const a = rig({ store });
    await a.r.start("talk", snap);
    a.r.event({ k: "line", text: "before the reload" });
    await a.advance(RECORD.chunkMs); // the page then dies: no stop()
    const b = rig({ store });
    b.set(1_000_000 + 9000);
    await b.r.start("talk", snap);
    expect((await store.header("talk"))!.segs.map((s) => s.at)).toEqual([0, 9000]);
    expect((await store.chunks("talk"))[0]!.events.some((e) => e.text === "before the reload")).toBe(true);
  });

  it("not enough space: does not start, says so once, the board carries on", async () => {
    const x = rig({ estimate: async () => ({ quota: 100 * 1024 * 1024, usage: 60 * 1024 * 1024 }) });
    expect(await x.r.start("talk", snap)).toBe(false);
    expect(await x.r.start("talk", snap)).toBe(false);
    expect(x.said).toEqual(["rec_full"]);
    const ok = rig({ estimate: async () => ({ quota: 1e9 }) });
    expect(await ok.r.start("talk", snap)).toBe(true);
    const none = rig({ estimate: async () => ({}) });
    expect(await none.r.start("talk", snap)).toBe(true);
  });

  it("storage full mid-talk: recording stops and says so once; another failure says it failed", async () => {
    const store = new MemoryChunks();
    const x = rig({ store });
    await x.r.start("talk", snap);
    store.putChunk = async () => { throw new DOMException("full", "QuotaExceededError"); };
    await x.advance(RECORD.chunkMs);
    expect(x.said).toEqual(["rec_full"]);
    expect(x.r.recording).toBe(false);
    x.r.event({ k: "line", text: "after" }); // ignored
    const y = rig();
    await y.r.start("talk", snap);
    y.store.putChunk = async () => { throw new Error("gone"); };
    await y.advance(RECORD.chunkMs);
    expect(y.said).toEqual(["rec_failed"]);
    const z = rig();
    z.store.header = async () => { throw new Error("no db"); };
    expect(await z.r.start("talk", snap)).toBe(false);
    expect(z.said).toEqual(["rec_failed"]);
  });

  it("the 2 h cap: the recording ends, says so once, and won't start again", async () => {
    const x = rig();
    await x.r.start("talk", snap);
    await x.advance(RECORD.capMs + RECORD.chunkMs);
    expect(x.said).toEqual(["rec_cap"]);
    expect(x.r.recording).toBe(false);
    expect((await x.store.header("talk"))!.endedAt).toBeDefined();
    expect(await x.r.start("talk", snap)).toBe(false);
    const late = rig({ store: new MemoryChunks() });
    await late.store.putHeader({ talk: "old", startedAt: 1_000_000 - RECORD.capMs, segs: [{ seg: 0, at: 0 }], durationMs: 10 });
    expect(await late.r.start("old", snap)).toBe(false); // started over 2 h ago
  });

  it("no MediaRecorder: records the board without sound and says so once", async () => {
    const x = rig({ audio: null });
    expect(await x.r.start("talk", snap)).toBe(true);
    expect(x.said).toEqual(["rec_no_audio"]);
    expect((await x.store.header("talk"))!.segs[0]!.mime).toBeUndefined();
    const y = rig({ audio: () => null });
    await y.r.start("talk", snap);
    expect(y.said).toEqual(["rec_no_audio"]);
    await x.advance(RECORD.chunkMs);
    expect(x.store.all[0]!.audio).toBeUndefined();
  });

  it("picks webm/opus where supported, else mp4, else none", () => {
    expect(pickAudioType(() => true)).toBe(AUDIO_TYPES[0]);
    expect(pickAudioType((t) => t === "audio/mp4")).toBe("audio/mp4");
    expect(pickAudioType(() => false)).toBeNull();
  });
});

describe("chunk stores", () => {
  const chunk = (talk: string, seg: number, seq: number): Chunk => ({ talk, seg, seq, events: [{ t: seg * 10 + seq, k: "line" }] });
  it.each([["memory", () => new MemoryChunks()], ["IndexedDB", () => new IdbChunks(new IDBFactory())]])("%s: headers, chunks in order, talks newest first, remove", async (_n, make) => {
    const s = make();
    expect(await s.header("a")).toBeNull();
    await s.putHeader({ talk: "a", startedAt: 1, segs: [], durationMs: 0 });
    await s.putHeader({ talk: "b", startedAt: 2, segs: [], durationMs: 0 });
    for (const c of [chunk("a", 1, 0), chunk("a", 0, 1), chunk("a", 0, 0), chunk("b", 0, 0)]) await s.putChunk(c);
    expect((await s.chunks("a")).map((c) => `${c.seg}.${c.seq}`)).toEqual(["0.0", "0.1", "1.0"]);
    expect((await s.talks()).map((h) => h.talk)).toEqual(["b", "a"]);
    await s.remove("a");
    expect(await s.header("a")).toBeNull();
    expect(await s.chunks("a")).toEqual([]);
    expect(await s.chunks("b")).toHaveLength(1);
  });
  it("IndexedDB refuses a broken chunk: the write fails (the recorder then stops and says so)", async () => {
    await expect(new IdbChunks(new IDBFactory()).putChunk({ talk: "a" } as Chunk)).rejects.toBeTruthy();
  });
  it("a request that fails rejects with its error", async () => {
    const r = { error: new Error("disk") } as unknown as IDBRequest<number> & { onerror: () => void };
    const p = done(r);
    r.onerror();
    await expect(p).rejects.toThrow("disk");
  });
  it("IndexedDB with the global factory", async () => {
    expect(await new IdbChunks().header("x")).toBeNull();
  });
});

describe("tapEditor", () => {
  type L = (d: { changes: { added: Record<string, never>; updated: Record<string, [unknown, unknown]>; removed: Record<string, unknown> } }) => void;
  const fake = () => {
    const ls: Record<string, L> = {};
    const ed = {
      store: { listen: vi.fn((fn: L, o: { scope: string }) => { ls[o.scope] = fn; return () => delete ls[o.scope]; }), allRecords: () => [{ id: "shape:a", typeName: "shape" }, { id: "page:1", typeName: "page" }, { id: "camera:1", typeName: "camera" }] },
      getCurrentPageId: () => "page:1",
      getCamera: () => ({ x: 1, y: 2, z: 1 }),
      getViewportScreenBounds: () => ({ w: 1280, h: 720 }),
    };
    return { ed: ed as unknown as TapEditor, ls };
  };
  it("store changes, camera moves and board switches become events; the snapshot holds the boards, page and camera", () => {
    const { ed, ls } = fake();
    const events: unknown[] = [];
    const off = tapEditor(ed, { event: (e) => events.push(e) });
    ls.document!({ changes: { added: { a: { id: "shape:b", typeName: "shape" } as never }, updated: { c: [{}, { id: "shape:a", typeName: "shape", x: 5 }] }, removed: { d: {} } } });
    ls.document!({ changes: { added: {}, updated: {}, removed: {} } });
    ls.session!({ changes: { added: {}, updated: { c: [{}, { id: "camera:1", typeName: "camera", x: 3, y: 4, z: 2 }], i: [{}, { id: "instance", typeName: "instance", currentPageId: "page:2" }], p: [{}, { id: "pointer", typeName: "pointer" }] }, removed: {} } });
    // The window resized: the screen size; the same page and size again: nothing.
    const inst = { id: "instance", typeName: "instance", currentPageId: "page:2", screenBounds: { w: 1280, h: 720 } };
    ls.session!({ changes: { added: {}, updated: { i: [{ ...inst, screenBounds: { w: 1440, h: 900 } }, inst] }, removed: {} } });
    ls.session!({ changes: { added: {}, updated: { i: [inst, inst] }, removed: {} } });
    expect(events).toEqual([
      { k: "store", added: [{ id: "shape:b", typeName: "shape" }], updated: [{ id: "shape:a", typeName: "shape", x: 5 }], removed: ["d"] },
      { k: "camera", id: "camera:1", x: 3, y: 4, z: 2 },
      { k: "page", id: "page:2" },
      { k: "screen", w: 1280, h: 720 },
    ]);
    expect(snapshotOf(ed)).toEqual({ records: [{ id: "shape:a", typeName: "shape" }, { id: "page:1", typeName: "page" }], page: "page:1", camera: { x: 1, y: 2, z: 1 }, screen: { w: 1280, h: 720 } });
    off();
    expect(Object.keys(ls)).toEqual([]);
  });
});
