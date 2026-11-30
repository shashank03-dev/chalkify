import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GEMINI, decideWithPool } from "@/server/gemini";
import { MODELS, POOL, Pool, lanesFromEnv, pacificDay, type Lane } from "@/server/pool";
import type { DecideContext } from "@/board/types";

const CTX: DecideContext = { recent: "Speed is distance over time.", fresh: "Speed is distance over time.", board: [] };
/** The model's tool calls: analyze, then write a formula. */
const DRAW = [{ name: "analyze", args: { heard: "speed is distance over time", plan: "write the formula", sure: 0.9 } }, { name: "write", args: { style: "formula", text: "v = d / t", title: "Speed" } }];
const PLAN = { heard: "speed is distance over time", plan: "write the formula", sure: 0.9, steps: [{ do: "draw", item: { kind: "formula", tex: "v = d / t", variables: [], title: "Speed" } }] };
const answer = (calls: { name: string; args: unknown }[]) => new Response(JSON.stringify({ candidates: [{ content: { role: "model", parts: calls.map((functionCall) => ({ functionCall })) } }] }), { status: 200 });
const keyOf = (init?: RequestInit) => (init?.headers as Record<string, string>)["x-goog-api-key"];
const modelOf = (url: string) => url.split("/models/")[1]!.split(":")[0]!;
const hang = (_u: string, init?: RequestInit) => new Promise<Response>((_, rej) => init!.signal!.addEventListener("abort", () => rej(new Error("aborted"))));
const ff = (f: unknown) => f as typeof fetch;

describe("lanesFromEnv", () => {
  it("crosses every key with every model, dedupes keys, never puts a key in the id", () => {
    const lanes = lanesFromEnv({ GEMINI_API_KEYS: " AQ.x1, AQ.y2 ,,AQ.x1", GEMINI_API_KEY: "AQ.z3" });
    expect(lanes).toHaveLength(3 * MODELS.length);
    expect(lanes.slice(0, 3).map((l) => [l.id, l.key, l.rank])).toEqual([["k1/gemini-3.5-flash-lite", "AQ.x1", 0], ["k2/gemini-3.5-flash-lite", "AQ.y2", 0], ["k3/gemini-3.5-flash-lite", "AQ.z3", 0]]);
    expect(lanes.every((l) => !l.id.includes(l.key))).toBe(true);
  });
  it("GEMINI_MODEL goes first; no keys means no lanes", () => {
    expect(lanesFromEnv({ GEMINI_API_KEY: "k", GEMINI_MODEL: "gemini-x" }).map((l) => l.model)).toEqual(["gemini-x", ...MODELS]);
    expect(lanesFromEnv({ GEMINI_API_KEY: "k", GEMINI_MODEL: MODELS[1] }).map((l) => l.model)).toEqual([MODELS[1], MODELS[0], MODELS[2]]);
    expect(lanesFromEnv({})).toEqual([]);
  });
});

describe("Pool", () => {
  let t = Date.UTC(2026, 10, 24, 18, 0, 0); // 10:00 Pacific
  const clock = () => t;
  const pool = (env = { GEMINI_API_KEYS: "a,b" }) => new Pool(lanesFromEnv(env), clock);
  beforeEach(() => (t = Date.UTC(2026, 10, 24, 18, 0, 0)));

  it("pacificDay rolls over at midnight Pacific, not UTC", () => {
    expect(pacificDay(Date.UTC(2026, 10, 25, 7, 59))).toBe("2026-11-24");
    expect(pacificDay(Date.UTC(2026, 10, 25, 8, 1))).toBe("2026-11-25");
  });

  it("spreads load: best model first, then the key with the most quota left, then least recently used", () => {
    const p = pool();
    const a = p.pick()!;
    expect(a.id).toBe("k1/gemini-3.5-flash-lite");
    p.start(a);
    expect(p.pick()!.id).toBe("k2/gemini-3.5-flash-lite"); // k1 has used more today
    p.start(p.pick()!);
    t += 1;
    expect(p.pick()!.id).toBe("k1/gemini-3.5-flash-lite"); // equal counts: k1 was used longest ago
  });

  it("a hedge prefers a model not tried yet, then a key not tried yet", () => {
    const p = pool();
    const first = p.pick()!;
    const second = p.pick([first])!;
    expect([second.model, second.keyIx]).toEqual([MODELS[1], 1]);
    const third = p.pick([first, second])!;
    expect(third.model).toBe(MODELS[2]);
    const lanes = [first, second, third];
    expect(p.pick(lanes)!.model).toBe(MODELS[0]); // models exhausted: back to the best one, on the other key
    expect(p.pick(p.lanes)).toBeNull();
  });

  it("stops a lane at POOL.rpm per minute and frees it a minute later", () => {
    const p = pool({ GEMINI_API_KEYS: "a" });
    const l = p.lanes[0]!;
    for (let i = 0; i < POOL.rpm; i++) p.start(l);
    expect(p.pick()!.id).not.toBe(l.id);
    t += 60_000;
    expect(p.pick()!.id).toBe(l.id);
  });

  it("stops a lane at POOL.rpd per day and frees it after midnight Pacific", () => {
    const p = pool({ GEMINI_API_KEYS: "a" });
    const l = p.lanes[0]!;
    for (let i = 0; i < POOL.rpd; i++) {
      p.start(l);
      t += 60_000 / POOL.rpm + 1; // stay under the minute limit
    }
    t = Date.UTC(2026, 10, 25, 7, 0); // still the 24th in Pacific
    expect(p.pick()!.id).not.toBe(l.id);
    t = Date.UTC(2026, 10, 25, 8, 30);
    expect(p.pick()!.id).toBe(l.id);
  });

  it("busy cools a lane for coolMs, doubling up to coolMaxMs; ok resets it", () => {
    const p = pool({ GEMINI_API_KEYS: "a" });
    const l = p.lanes[0]!;
    const usable = () => p.pick()?.id === l.id;
    p.report(l, "busy");
    expect(usable()).toBe(false);
    t += POOL.coolMs;
    expect(usable()).toBe(true);
    p.report(l, "busy");
    t += POOL.coolMs;
    expect(usable()).toBe(false); // second failure: 2x
    t += POOL.coolMs;
    expect(usable()).toBe(true);
    for (let i = 0; i < 10; i++) p.report(l, "busy");
    t += POOL.coolMaxMs;
    expect(usable()).toBe(true); // capped
    p.report(l, "ok", 900);
    p.report(l, "busy");
    t += POOL.coolMs;
    expect(usable()).toBe(true); // back to the first step
  });

  it("minute quota parks a lane for a minute; dead parks it for coolMaxMs; daily quota until tomorrow", () => {
    const p = pool({ GEMINI_API_KEYS: "a" });
    const [x, y, z] = p.lanes as [Lane, Lane, Lane];
    p.report(x, "quota_minute");
    p.report(y, "dead");
    p.report(z, "quota_day");
    expect(p.pick()).toBeNull();
    expect(p.allSpent()).toBe(false);
    t += POOL.minuteCoolMs;
    expect(p.pick()!.id).toBe(x.id);
    t += POOL.coolMaxMs;
    expect(p.pick([x])!.id).toBe(y.id);
    expect(p.pick([x, y])).toBeNull();
    t = Date.UTC(2026, 10, 25, 9, 0);
    expect(p.pick([x, y])!.id).toBe(z.id);
  });

  it("allSpent only when every lane hit its daily quota or day budget", () => {
    const p = pool({ GEMINI_API_KEYS: "a" });
    const [x, y, z] = p.lanes as [Lane, Lane, Lane];
    p.report(x, "quota_day");
    p.report(y, "quota_day");
    expect(p.allSpent()).toBe(false);
    for (let i = 0; i < POOL.rpd; i++) p.start(z);
    expect(p.allSpent()).toBe(true);
  });

  it("hedge time: default until 3 samples, then p90 clamped to [hedgeMinMs, hedgeMaxMs]", () => {
    const p = pool({ GEMINI_API_KEYS: "a" });
    const l = p.lanes[0]!;
    p.report(l, "ok", 100);
    p.report(l, "ok", 100);
    expect(p.hedgeMs(l)).toBe(POOL.hedgeDefaultMs);
    p.report(l, "ok", 100);
    expect(p.hedgeMs(l)).toBe(POOL.hedgeMinMs);
    for (let i = 0; i < POOL.latSamples; i++) p.report(l, "ok", 1200 + i);
    expect(p.hedgeMs(l)).toBe(1200 + Math.floor(POOL.latSamples * 0.9));
    for (let i = 0; i < POOL.latSamples; i++) p.report(l, "ok", 9000);
    expect(p.hedgeMs(l)).toBe(POOL.hedgeMaxMs);
  });

  it("uses the real clock by default", () => {
    expect(new Pool(lanesFromEnv({ GEMINI_API_KEY: "k" })).pick()).not.toBeNull();
  });
});

describe("decideWithPool", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const two = () => new Pool(lanesFromEnv({ GEMINI_API_KEYS: "KA,KB" }));

  it("returns the decision, its time and lane; sends the key only as a header", async () => {
    let t = 1000;
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      t += 1200;
      expect(url).not.toContain("KA");
      expect(String(init?.body)).not.toContain("KA");
      expect(keyOf(init)).toBe("KA");
      return answer(DRAW);
    });
    const r = await decideWithPool(CTX, two(), { fetchFn: ff(f), now: () => t });
    expect(r).toEqual({ ok: true, plan: PLAN, ms: 1200, via: "k1/gemini-3.5-flash-lite", raw: JSON.stringify(DRAW), tries: [{ lane: "k1/gemini-3.5-flash-lite", kind: "ok", ms: 1200 }] });
  });

  it("a 503 hedges at once to another model, and the busy lane is cooled for the next decision", async () => {
    const p = two();
    const f = vi.fn(async (url: string) => (modelOf(url) === MODELS[0] ? new Response("{}", { status: 503 }) : answer(DRAW)));
    const r = await decideWithPool(CTX, p, { fetchFn: ff(f) });
    expect(r).toMatchObject({ ok: true, via: `k2/${MODELS[1]}` });
    expect(f).toHaveBeenCalledTimes(2);
    const g = vi.fn(async () => answer(DRAW));
    expect(await decideWithPool(CTX, p, { fetchFn: ff(g) })).toMatchObject({ via: `k2/${MODELS[0]}` }); // k1 model 0 is cooling
  });

  it("an answer that took two calls counts as two against the lane's minute budget", async () => {
    const p = new Pool([lanesFromEnv({ GEMINI_API_KEY: "K" })[0]!]);
    let n = 0;
    // Every first call only analyzes, so every answer needs a second call.
    const f = vi.fn(async () => (n++ % 2 === 0 ? answer([DRAW[0]!]) : answer([DRAW[1]!])));
    for (let i = 0; i < POOL.rpm / 2; i++) expect((await decideWithPool(CTX, p, { fetchFn: ff(f) })).ok).toBe(true);
    expect(f).toHaveBeenCalledTimes(POOL.rpm);
    expect(await decideWithPool(CTX, p, { fetchFn: ff(f) })).toMatchObject({ ok: false, error: "busy" }); // the minute is spent
    expect(f).toHaveBeenCalledTimes(POOL.rpm);
  });

  it("a slow lane gets a hedge after hedgeMs; the first answer wins and the loser is aborted", async () => {
    const p = two();
    const signals: AbortSignal[] = [];
    const f = vi.fn((url: string, init?: RequestInit) => {
      signals.push(init!.signal!);
      return signals.length === 1 ? hang(url, init) : Promise.resolve(answer(DRAW));
    });
    const run = decideWithPool(CTX, p, { fetchFn: ff(f) });
    await vi.advanceTimersByTimeAsync(POOL.hedgeDefaultMs - 1);
    expect(f).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect((await run).ok).toBe(true);
    expect(signals[0]!.aborted).toBe(true);
    // The log says which lane answered and which was cancelled when it lost.
    expect((await run).tries!.map((t) => [t.lane.split("/")[0], t.kind])).toEqual([["k2", "ok"], ["k1", "cancelled"]]);
    const first = "k1/gemini-3.5-flash-lite";
    expect(p.pick(p.lanes.filter((l) => l.id !== first))!.id).toBe(first); // the cancelled lane was not blamed (not cooling)
  });

  it("an answer with no tool call, or cut off, counts against the lane and the next lane answers", async () => {
    const seq = [
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "I would draw a formula." }] } }] })),
      new Response(JSON.stringify({ candidates: [{ content: { parts: [{}] } }] })),
      new Response(JSON.stringify({ candidates: [] })),
      answer(DRAW),
    ];
    const f = vi.fn(async () => seq.shift()!);
    expect(await decideWithPool(CTX, two(), { fetchFn: ff(f) })).toMatchObject({ ok: true });
    expect(f).toHaveBeenCalledTimes(GEMINI.maxAttempts);
  });

  it("everything hangs: each call times out, then busy, within the deadline", async () => {
    const f = vi.fn(hang);
    const run = decideWithPool(CTX, two(), { fetchFn: ff(f) });
    await vi.advanceTimersByTimeAsync(GEMINI.deadlineMs);
    expect(await run).toMatchObject({ ok: false, error: "busy" });
    expect(f.mock.calls.length).toBeLessThanOrEqual(GEMINI.maxAttempts);
  });

  it("stops after maxAttempts lanes and says busy", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 503 }));
    const r = await decideWithPool(CTX, two(), { fetchFn: ff(f) });
    expect(r).toMatchObject({ ok: false, error: "busy" });
    expect(f).toHaveBeenCalledTimes(GEMINI.maxAttempts);
    // Each lane's try is in the result, for the log: why the decision failed.
    expect(r.tries!.map((t) => t.kind)).toEqual(Array(GEMINI.maxAttempts).fill("busy"));
  });

  it("daily quota on every lane is 'quota'; a minute 429 or unreadable 429 is busy", async () => {
    const p = new Pool(lanesFromEnv({ GEMINI_API_KEY: "k" }));
    const day = vi.fn(async () => new Response('{"error":{"message":"requests per day limit exceeded"}}', { status: 429 }));
    expect(await decideWithPool(CTX, p, { fetchFn: ff(day) })).toMatchObject({ ok: false, error: "quota" });
    expect(await decideWithPool(CTX, p, { fetchFn: ff(day) })).toMatchObject({ ok: false, error: "quota" }); // nothing left: no call
    expect(day).toHaveBeenCalledTimes(MODELS.length);
    const unreadable = () => {
      const r = new Response("x", { status: 429 });
      vi.spyOn(r, "text").mockRejectedValue(new Error("stream"));
      return r;
    };
    const minute = vi.fn(async () => unreadable());
    expect(await decideWithPool(CTX, new Pool(lanesFromEnv({ GEMINI_API_KEY: "k" })), { fetchFn: ff(minute) })).toMatchObject({ ok: false, error: "busy" });
  });

  it("400s on every lane are a failure", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 403 }));
    expect(await decideWithPool(CTX, new Pool(lanesFromEnv({ GEMINI_API_KEY: "k" })), { fetchFn: ff(f) })).toMatchObject({ ok: false, error: "failed" });
  });

  it("no usable lane at all is busy without a call", async () => {
    const f = vi.fn();
    expect(await decideWithPool(CTX, new Pool([]), { fetchFn: ff(f) })).toMatchObject({ ok: false, error: "quota" }); // no lanes: every() is true
    const p = new Pool(lanesFromEnv({ GEMINI_API_KEY: "k" }));
    for (const l of p.lanes) p.report(l, "busy");
    expect(await decideWithPool(CTX, p, { fetchFn: ff(f) })).toMatchObject({ ok: false, error: "busy" });
    expect(f).not.toHaveBeenCalled();
  });

  it("a late answer after the decision settled is ignored", async () => {
    let late: (r: Response) => void = () => undefined;
    let n = 0;
    const f = vi.fn(() => (n++ === 0 ? new Promise<Response>((res) => (late = res)) : Promise.resolve(answer(DRAW))));
    const run = decideWithPool(CTX, two(), { fetchFn: ff(f) });
    await vi.advanceTimersByTimeAsync(POOL.hedgeDefaultMs);
    expect((await run).ok).toBe(true);
    late(new Response("{}", { status: 503 }));
    await vi.advanceTimersByTimeAsync(0);
  });

  it("uses the real fetch and clock when none are injected", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(answer(DRAW));
    expect((await decideWithPool(CTX, two())).ok).toBe(true);
    spy.mockRestore();
  });
});
