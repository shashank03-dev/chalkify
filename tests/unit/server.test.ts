import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GEMINI, MODELS, decideWithGemini } from "@/server/gemini";
import { guard, GUARD, RateLimiter, readJson } from "@/server/guard";
import { decideHandler, tokenHandler, type Deps } from "@/server/handlers";
import type { DecideContext } from "@/board/types";

const CTX: DecideContext = { recent: "Speed is distance over time.", fresh: "Speed is distance over time.", board: [] };
const URL_ = "http://localhost:3000/api/x";
const req = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(URL_, { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3000", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const gemini = (obj: unknown) => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }), { status: 200 });
const DRAW = { action: "draw", confidence: 0.9, items: [{ kind: "formula", tex: "v = d / t", title: "Speed" }] };

describe("guard", () => {
  it("allows same-origin and origin-less requests", () => {
    const l = new RateLimiter(10);
    expect(guard(req("{}"), l)).toBeNull();
    expect(guard(new Request(URL_, { method: "POST" }), l)).toBeNull();
  });
  it("blocks cross-origin and cross-site requests", async () => {
    const l = new RateLimiter(10);
    expect(guard(req("{}", { origin: "https://evil.example" }), l)?.status).toBe(403);
    const r = guard(new Request(URL_, { method: "POST", headers: { "sec-fetch-site": "cross-site" } }), l);
    expect(r?.status).toBe(403);
    expect(await r!.json()).toEqual({ error: "forbidden" });
  });
  it("rejects a declared body over the cap", () => {
    expect(guard(req("{}", { "content-length": String(GUARD.maxBytes + 1) }), new RateLimiter(10))?.status).toBe(413);
  });
  it("rate limits per IP inside the window, then lets it through again", () => {
    let t = 0;
    const l = new RateLimiter(2, 60_000, () => t);
    const ip = (a: string) => req("{}", { "x-forwarded-for": `${a}, 10.0.0.1` });
    expect(guard(ip("1.1.1.1"), l)).toBeNull();
    expect(guard(ip("1.1.1.1"), l)).toBeNull();
    expect(guard(ip("1.1.1.1"), l)?.status).toBe(429);
    expect(guard(ip("2.2.2.2"), l)).toBeNull(); // other IP unaffected
    t = 60_000;
    expect(guard(ip("1.1.1.1"), l)).toBeNull();
  });
  it("readJson enforces the real byte size and parses JSON", async () => {
    expect(await readJson(req({ a: 1 }))).toEqual({ ok: true, value: { a: 1 } });
    const big = await readJson(req("x".repeat(GUARD.maxBytes + 1)));
    expect(big.ok || big.res.status).toBe(413);
    const bad = await readJson(req("{nope"));
    expect(bad.ok || bad.res.status).toBe(400);
    const used = req("{}");
    await used.text();
    const gone = await readJson(used); // body already consumed
    expect(gone.ok || gone.res.status).toBe(400);
  });
});

describe("decideWithGemini", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("returns the parsed decision and how long it took; never sends the key in the body", async () => {
    let t = 1000;
    const f = vi.fn(async (_url: string, init?: RequestInit) => {
      t += 1200;
      expect(String(init?.body)).not.toContain("SECRET");
      return gemini(DRAW);
    });
    const r = await decideWithGemini(CTX, { apiKey: "SECRET", fetchFn: f as unknown as typeof fetch, now: () => t });
    expect(r).toEqual({ ok: true, decision: { action: "draw", confidence: 0.9, items: [{ kind: "formula", tex: "v = d / t", variables: [], title: "Speed" }] }, ms: 1200 });
    expect(f.mock.calls[0]![0]).toContain(`/models/${MODELS[0]}:generateContent?key=SECRET`);
  });

  it("primary 503 -> hedges to the second model at once", async () => {
    const f = vi.fn(async (url: string) => (url.includes(MODELS[0]) ? new Response("{}", { status: 503 }) : gemini(DRAW)));
    const r = await decideWithGemini(CTX, { apiKey: "k", fetchFn: f as unknown as typeof fetch });
    expect(r.ok).toBe(true);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("slow primary -> hedge starts after hedgeMs and the first answer wins; the loser is aborted", async () => {
    const signals: AbortSignal[] = [];
    const f = vi.fn((url: string, init?: RequestInit) => {
      signals.push(init!.signal!);
      if (url.includes(MODELS[0])) return new Promise<Response>((_, rej) => init!.signal!.addEventListener("abort", () => rej(new Error("aborted"))));
      return Promise.resolve(gemini(DRAW));
    });
    const p = decideWithGemini(CTX, { apiKey: "k", fetchFn: f as unknown as typeof fetch });
    await vi.advanceTimersByTimeAsync(GEMINI.hedgeMs - 1);
    expect(f).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    const r = await p;
    expect(r.ok).toBe(true);
    expect(signals[0]!.aborted).toBe(true);
  });

  it("both models hang -> each times out, two rounds, then busy", async () => {
    const f = vi.fn((_u: string, init?: RequestInit) => new Promise<Response>((_, rej) => init!.signal!.addEventListener("abort", () => rej(new Error("timeout")))));
    const p = decideWithGemini(CTX, { apiKey: "k", fetchFn: f as unknown as typeof fetch });
    await vi.advanceTimersByTimeAsync((GEMINI.hedgeMs + GEMINI.timeoutMs) * GEMINI.rounds + 10);
    expect(await p).toEqual({ ok: false, error: "busy" });
    expect(f).toHaveBeenCalledTimes(4);
  });

  it("429, empty answers and bad JSON: busy is retried, bad JSON is a valid 'none'", async () => {
    const seq = [new Response("{}", { status: 429 }), new Response(JSON.stringify({ candidates: [] }), { status: 200 }), new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "not json" }] } }] }), { status: 200 })];
    const f = vi.fn(async () => seq.shift()!);
    const r = await decideWithGemini(CTX, { apiKey: "k", fetchFn: f as unknown as typeof fetch });
    expect(r).toMatchObject({ ok: true, decision: { action: "none" } });
    expect(f).toHaveBeenCalledTimes(3);
  });

  it("a used-up daily quota is 'quota' and not retried; a busy answer in the round still earns a second round", async () => {
    const day = () => new Response('{"error":{"message":"Generate content requests per day limit exceeded"}}', { status: 429 });
    const f = vi.fn(async () => day());
    expect(await decideWithGemini(CTX, { apiKey: "k", fetchFn: f as unknown as typeof fetch })).toEqual({ ok: false, error: "quota" });
    expect(f).toHaveBeenCalledTimes(2); // one round: quota does not come back in seconds
    const unreadable = new Response("x", { status: 429 });
    vi.spyOn(unreadable, "text").mockRejectedValue(new Error("stream"));
    const seq = [day(), unreadable, day(), day()];
    const g = vi.fn(async () => seq.shift()!);
    expect(await decideWithGemini(CTX, { apiKey: "k", fetchFn: g as unknown as typeof fetch })).toEqual({ ok: false, error: "quota" });
    expect(g).toHaveBeenCalledTimes(4); // the unreadable 429 counted as busy, so a second round ran
  });

  it("parts without text count as an empty answer (busy)", async () => {
    const seq = [new Response(JSON.stringify({ candidates: [{ content: { parts: [{}] } }] })), gemini(DRAW)];
    const f = vi.fn(async () => seq.shift()!);
    expect((await decideWithGemini(CTX, { apiKey: "k", fetchFn: f as unknown as typeof fetch })).ok).toBe(true);
  });

  it("with a single model the hedge timer has nothing to start", async () => {
    let answer: (r: Response) => void = () => undefined;
    const f = vi.fn(() => new Promise<Response>((res) => (answer = res)));
    const p = decideWithGemini(CTX, { apiKey: "k", model: MODELS[1], fetchFn: f as unknown as typeof fetch });
    await vi.advanceTimersByTimeAsync(GEMINI.hedgeMs + 1);
    expect(f).toHaveBeenCalledTimes(1);
    answer(gemini(DRAW));
    expect((await p).ok).toBe(true);
  });

  it("a 400 from both models is a failure, not retried in a second round", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 400 }));
    expect(await decideWithGemini(CTX, { apiKey: "k", fetchFn: f as unknown as typeof fetch })).toEqual({ ok: false, error: "failed" });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("a model override replaces the primary; overriding with the hedge model leaves one model", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 400 }));
    await decideWithGemini(CTX, { apiKey: "k", model: MODELS[1], fetchFn: f as unknown as typeof fetch });
    expect(f).toHaveBeenCalledTimes(1);
    const g = vi.fn(async (_url: string) => gemini(DRAW));
    await decideWithGemini(CTX, { apiKey: "k", model: "gemini-custom", fetchFn: g as unknown as typeof fetch });
    expect(g.mock.calls[0]![0]).toContain("/models/gemini-custom:");
  });

  it("a late failure after the round already finished is ignored", async () => {
    let failLate: (r: Response) => void = () => undefined;
    const f = vi.fn((url: string) => (url.includes(MODELS[0]) ? Promise.resolve(gemini(DRAW)) : new Promise<Response>((res) => (failLate = res))));
    const p = decideWithGemini(CTX, { apiKey: "k", fetchFn: f as unknown as typeof fetch });
    expect((await p).ok).toBe(true);
    failLate(new Response("{}", { status: 503 })); // never launched in practice; resolves harmlessly
  });

  it("uses the real fetch and clock when none are injected", async () => {
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(gemini(DRAW));
    expect((await decideWithGemini(CTX, { apiKey: "k" })).ok).toBe(true);
    spy.mockRestore();
  });
});

describe("handlers", () => {
  const deps = (env: Deps["env"], fetchFn: unknown): Deps => ({ env, fetchFn: fetchFn as typeof fetch, limiter: new RateLimiter(100) });

  it("token: 503 without a key, 502 when Deepgram refuses or errors, the token when it grants", async () => {
    expect((await tokenHandler(req({}), deps({}, vi.fn()))).status).toBe(503);
    expect((await tokenHandler(req({}), deps({ DEEPGRAM_API_KEY: "k" }, vi.fn(async () => new Response("{}", { status: 403 }))))).status).toBe(502);
    expect((await tokenHandler(req({}), deps({ DEEPGRAM_API_KEY: "k" }, vi.fn(async () => new Response("{}", { status: 200 }))))).status).toBe(502);
    expect((await tokenHandler(req({}), deps({ DEEPGRAM_API_KEY: "k" }, vi.fn(async () => { throw new Error("net"); })))).status).toBe(502);
    const f = vi.fn(async (_u: string, init?: RequestInit) => {
      expect((init?.headers as Record<string, string>).authorization).toBe("Token k");
      expect(JSON.parse(String(init?.body))).toEqual({ ttl_seconds: 30 });
      return new Response(JSON.stringify({ access_token: "jwt", expires_in: 30 }));
    });
    const ok = await tokenHandler(req({}), deps({ DEEPGRAM_API_KEY: "k" }, f));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(await ok.json()).toEqual({ token: "jwt", expiresIn: 30 });
    const noTtl = await tokenHandler(req({}), deps({ DEEPGRAM_API_KEY: "k" }, vi.fn(async () => new Response(JSON.stringify({ access_token: "jwt" })))));
    expect(await noTtl.json()).toEqual({ token: "jwt", expiresIn: 30 });
  });

  it("token and decide are guarded", async () => {
    expect((await tokenHandler(req({}, { origin: "https://x.example" }), deps({ DEEPGRAM_API_KEY: "k" }, vi.fn()))).status).toBe(403);
    expect((await decideHandler(req(CTX, { origin: "https://x.example" }), deps({ GEMINI_API_KEY: "k" }, vi.fn()))).status).toBe(403);
  });

  it("decide: validates the body, needs a key, maps busy/failed, returns the decision", async () => {
    const d = (fetchFn: unknown, env: Deps["env"] = { GEMINI_API_KEY: "k" }) => deps(env, fetchFn);
    expect((await decideHandler(req("{bad"), d(vi.fn()))).status).toBe(400);
    expect((await decideHandler(req({ recent: "", fresh: "   ", board: [] }), d(vi.fn()))).status).toBe(400);
    expect((await decideHandler(req(CTX), d(vi.fn(), {}))).status).toBe(503);
    const ok = await decideHandler(req(CTX), d(vi.fn(async () => gemini(DRAW)), { GEMINI_API_KEY: "k", GEMINI_MODEL: "" }));
    expect(ok.status).toBe(200);
    expect((await ok.json()).decision.action).toBe("draw");
    const failed = await decideHandler(req(CTX), d(vi.fn(async () => new Response("{}", { status: 400 }))));
    expect([failed.status, await failed.json()]).toEqual([502, { error: "failed" }]);
  });

  it("decide: busy maps to 503", async () => {
    vi.useFakeTimers();
    const p = decideHandler(req(CTX), deps({ GEMINI_API_KEY: "k" }, vi.fn(async () => new Response("{}", { status: 503 }))));
    await vi.advanceTimersByTimeAsync(20_000);
    const r = await p;
    vi.useRealTimers();
    expect([r.status, await r.json()]).toEqual([503, { error: "busy" }]);
  });

  it("decide: a used-up daily quota maps to 503 quota", async () => {
    const r = await decideHandler(req(CTX), deps({ GEMINI_API_KEY: "k" }, vi.fn(async () => new Response("requests per day", { status: 429 }))));
    expect([r.status, await r.json()]).toEqual([503, { error: "quota" }]);
  });
});
