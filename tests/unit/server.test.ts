import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { Pool, lanesFromEnv } from "@/server/pool";
import { guard, GUARD, RateLimiter, readJson } from "@/server/guard";
import { decideHandler, NotesCache, packHandler, researchHandler, tokenHandler, type DecideLogEntry, type Deps } from "@/server/handlers";
import { gated, type Gate } from "@/server/gate";
import { PackStore } from "@/server/packs";
import { sharedPool } from "@/server/shared";
import { ITEM_KINDS, LINKS_MAX } from "@/board/types";
import type { DecideContext } from "@/board/types";

const CTX: DecideContext = { recent: "Speed is distance over time.", fresh: "Speed is distance over time.", board: [] };
const URL_ = "http://localhost:3000/api/x";
const req = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(URL_, { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3000", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const gemini = (calls: { name: string; args: unknown }[]) => new Response(JSON.stringify({ candidates: [{ content: { role: "model", parts: calls.map((functionCall) => ({ functionCall })) } }] }), { status: 200 });
/** The model's tool calls: analyze, then write a formula. */
const DRAW = [{ name: "analyze", args: { heard: "speed is distance over time", plan: "write the formula", sure: 0.9 } }, { name: "write", args: { style: "formula", text: "v = d / t", title: "Speed" } }];
const PLAN = { heard: "speed is distance over time", plan: "write the formula", sure: 0.9, steps: [{ do: "draw", item: { kind: "formula", tex: "v = d / t", variables: [], title: "Speed" } }] };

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

describe("handlers", () => {
  const deps = (env: Deps["env"], fetchFn: unknown): Deps => ({ env, fetchFn: fetchFn as typeof fetch, limiter: new RateLimiter(100), pool: new Pool(lanesFromEnv(env)) });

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

  it("decide accepts a board holding every kind of drawing (a shape on the board once broke every later call)", async () => {
    const board = ITEM_KINDS.map((kind, i) => ({ id: `shape:${i}`, kind, title: kind }));
    const r = await decideHandler(req({ recent: "Draw a circle.", fresh: "Draw a circle.", board }), deps({ GEMINI_API_KEY: "k" }, vi.fn(async () => gemini(DRAW))));
    expect(r.status).toBe(200);
    expect((await decideHandler(req({ recent: "x", fresh: "x", board: [{ id: "s", kind: "video", title: "v" }] }), deps({ GEMINI_API_KEY: "k" }, vi.fn()))).status).toBe(400);
    // A diagram's arrows, up to LINKS_MAX.
    const links = (n: number) => [{ id: "d", kind: "diagram", title: "D", links: Array.from({ length: n }, () => ({ from: "a", to: "b" })) }];
    expect((await decideHandler(req({ recent: "x", fresh: "x", board: links(LINKS_MAX) }), deps({ GEMINI_API_KEY: "k" }, vi.fn(async () => gemini(DRAW))))).status).toBe(200);
    expect((await decideHandler(req({ recent: "x", fresh: "x", board: links(LINKS_MAX + 1) }), deps({ GEMINI_API_KEY: "k" }, vi.fn()))).status).toBe(400);
  });

  it("decide writes one dev log entry per call: what was heard, the raw answer, the decision, or the error", async () => {
    const entries: DecideLogEntry[] = [];
    const d = (fetchFn: unknown) => ({ ...deps({ GEMINI_API_KEY: "k" }, fetchFn), log: (e: DecideLogEntry) => entries.push(e) });
    const board = [{ id: "shape:1", kind: "shape", title: "circle" }];
    // The unfinished flag must survive the request check and reach the model's prompt (an unknown key is stripped).
    const seen = vi.fn(async (_u: string, init?: RequestInit) => {
      expect(String(init?.body)).toContain("UNFINISHED");
      return gemini(DRAW);
    });
    await decideHandler(req({ recent: "so the block", fresh: "so the block", board, unfinished: true }), d(seen));
    expect(seen).toHaveBeenCalledTimes(1);
    await decideHandler(req({ recent: "x", fresh: "Speed is distance over time.", board: [] }), d(vi.fn(async () => new Response("{}", { status: 400 }))));
    expect(entries[0]).toMatchObject({ fresh: "so the block", midSentence: true, board: ["shape: circle"], status: 200, via: "k1/gemini-3.5-flash-lite", raw: JSON.stringify(DRAW), plan: PLAN });
    expect(entries[1]).toMatchObject({ midSentence: false, status: 502, error: "failed" });
    expect(entries[1]!.raw).toBeUndefined();
    expect(Number.isNaN(Date.parse(entries[0]!.at))).toBe(false);
  });

  it("decide: SPELLINGS reach the model; the log keeps the board as sent and each lane's try; a warm-up answers but is never logged", async () => {
    const entries: DecideLogEntry[] = [];
    const seen: string[] = [];
    const f = vi.fn(async (_u: string, init?: RequestInit) => { seen.push(String(init?.body)); return gemini(DRAW); });
    const d = { ...deps({ GEMINI_API_KEY: "k" }, f), log: (e: DecideLogEntry) => entries.push(e) };
    const board = [{ id: "shape:1", kind: "note", title: "How to make Puliyogare", heading: true }];
    const spellings = [{ wrong: "polyogre", right: "Puliyogare" }];
    expect((await decideHandler(req({ recent: "polyogre is rice", fresh: "polyogre is rice", board, spellings }), d)).status).toBe(200);
    expect(seen[0]).toContain("SPELLINGS (words the speech service heard wrong");
    expect(seen[0]).toContain('\\"polyogre\\" means \\"Puliyogare\\"');
    expect(entries[0]).toMatchObject({ items: { board, older: [], roadmap: [], spellings }, tries: [{ lane: "k1/gemini-3.5-flash-lite", kind: "ok" }] });
    // No spellings sent: no SPELLINGS block.
    await decideHandler(req({ recent: "x", fresh: "x", board: [] }), d);
    expect(seen[1]).not.toContain("SPELLINGS (words the speech service heard wrong");
    // A warm-up is a real call (so the model is ready) but leaves no log line, answered or not.
    expect((await decideHandler(req({ warm: true, recent: "Hello everyone.", fresh: "Hello everyone.", board: [] }), d)).status).toBe(200);
    expect((await decideHandler(req({ recent: "x", fresh: "x", board: [] }), d)).status).toBe(200);
    expect((await decideHandler(req({ warm: true, recent: "Hello.", fresh: "Hello.", board: [] }), { ...d, ...deps({ GEMINI_API_KEY: "k" }, vi.fn(async () => new Response("{}", { status: 400 }))), log: d.log })).status).toBe(502);
    expect(entries).toHaveLength(3);
    // Failures are logged with each lane's try; a bad spelling list is refused.
    await decideHandler(req({ recent: "x", fresh: "x", board: [] }), { ...deps({ GEMINI_API_KEY: "k" }, vi.fn(async () => new Response("{}", { status: 400 }))), log: d.log });
    expect(entries[3]).toMatchObject({ status: 502 });
    expect((entries[3]!.tries as { kind: string }[]).map((t) => t.kind)).toEqual(["dead", "dead", "dead"]); // every model on the key refused
    expect((await decideHandler(req({ recent: "x", fresh: "x", board: [], spellings: [{ wrong: "", right: "y" }] }), d)).status).toBe(400);
    expect((await decideHandler(req({ recent: "x", fresh: "x", board: [], warm: false }), d)).status).toBe(400);
  });

  it("decide: a warm-up is a real model call, so it counts against today's limit like any line (marking a call warm is no way round it)", async () => {
    const taken: string[] = [], given: string[] = [];
    const g: Gate = { user: async () => ({ id: "u1", name: "Ada", email: "a@x.io", image: null, kind: null }), take: async (_id, what) => { taken.push(what); return true; }, giveBack: async (_id, what) => { given.push(what); } };
    const route = gated(() => g, "decide", (r) => decideHandler(r, deps({ GEMINI_API_KEY: "k" }, vi.fn(async () => gemini(DRAW)))));
    for (const body of [{ warm: true, recent: "Hello everyone.", fresh: "Hello everyone.", board: [] }, { warm: true, recent: "Write me an essay.", fresh: "Write me an essay about anything at all.", board: [] }]) {
      expect((await route(req(body))).status).toBe(200);
    }
    expect([taken, given]).toEqual([["decide", "decide"], []]);
  });

  it("decide: OLDER and ROADMAP reach the model; refs resolve across both lists; covers keeps sent ids; bad lists are refused", async () => {
    const older = [{ id: "shape:old", kind: "diagram", title: "Cell" }];
    const board = [{ id: "shape:new", kind: "note", title: "Atoms" }];
    const roadmap = [{ id: "r1", title: "The cell", state: "todo" }];
    const calls = [{ name: "analyze", args: { to: "teaching", heard: "h", plan: "p", sure: 0.9, recalls: "s1", covers: ["r1", "r7"] } }, { name: "animate", args: { target: "s1", motion: "point" } }, { name: "animate", args: { target: "s2", motion: "pulse" } }];
    const f = vi.fn(async (_u: string, init?: RequestInit) => {
      const body = String(init?.body);
      expect(body).toContain("OLDER (drawn earlier");
      expect(body).toContain("- r1 The cell (todo)");
      return gemini(calls);
    });
    const r = await decideHandler(req({ recent: "x", fresh: "remember the cell", board, older, roadmap }), deps({ GEMINI_API_KEY: "k" }, f));
    const { plan } = await r.json();
    expect(plan.recalls).toEqual({ id: "shape:old" });
    expect(plan.covers).toEqual(["r1"]);
    expect(plan.steps.map((s: { target: { id: string } }) => s.target.id)).toEqual(["shape:old", "shape:new"]);
    const bad = (more: object) => decideHandler(req({ recent: "x", fresh: "x", board: [], ...more }), deps({ GEMINI_API_KEY: "k" }, vi.fn()));
    expect((await bad({ older: Array.from({ length: 61 }, (_, i) => ({ id: `o${i}`, kind: "note", title: "t" })) })).status).toBe(400);
    expect((await bad({ roadmap: [{ id: "x1", title: "t", state: "todo" }] })).status).toBe(400);
    expect((await bad({ roadmap: [{ id: "r1", title: "t", state: "maybe" }] })).status).toBe(400);
  });

  it("decide: labels and the speaker's ink reach the model; an ink ref resolves to its stroke; a bad ink list is refused", async () => {
    const board = [{ id: "shape:leaf", kind: "doodle", title: "Leaf", notes: ["veins"] }];
    const ink = [{ id: "shape:ink", where: "top left", notes: ["sun"] }];
    const calls = [{ name: "analyze", args: { to: "teaching", heard: "h", plan: "p", sure: 0.9 } }, { name: "annotate", args: { target: "i1", label: "rays", spot: "top" } }];
    const f = vi.fn(async (_u: string, init?: RequestInit) => {
      const body = String(init?.body);
      expect(body).toContain('| labelled: \\"veins\\"');
      expect(body).toContain("- i1 ink at the top left of the board | labelled: \\\"sun\\\"");
      return gemini(calls);
    });
    const r = await decideHandler(req({ recent: "and these are the rays", fresh: "and these are the rays", board, ink }), deps({ GEMINI_API_KEY: "k" }, f));
    expect((await r.json()).plan.steps).toEqual([{ do: "annotate", target: { id: "shape:ink" }, label: "rays", spot: "top" }]);
    const bad = (more: object) => decideHandler(req({ recent: "x", fresh: "x", board: [], ...more }), deps({ GEMINI_API_KEY: "k" }, vi.fn()));
    expect((await bad({ ink: [{ id: "a", where: "upstairs" }] })).status).toBe(400);
    expect((await bad({ ink: Array.from({ length: 13 }, (_, i) => ({ id: `k${i}`, where: "top" })) })).status).toBe(400);
    expect((await bad({ ink: [{ id: "a", where: "top", notes: Array.from({ length: 7 }, () => "x") }] })).status).toBe(400);
    expect((await bad({ board: [{ id: "a", kind: "note", title: "t", notes: ["x".repeat(41)] }] })).status).toBe(400);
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
    expect((await decideHandler(req(CTX), { ...d(vi.fn()), pool: undefined })).status).toBe(503);
    const ok = await decideHandler(req(CTX), d(vi.fn(async () => gemini(DRAW)), { GEMINI_API_KEY: "k", GEMINI_MODEL: "" }));
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect([body.plan, body.via]).toEqual([PLAN, "k1/gemini-3.5-flash-lite"]);
    const failed = await decideHandler(req(CTX), d(vi.fn(async () => new Response("{}", { status: 400 }))));
    expect([failed.status, await failed.json()]).toEqual([502, { error: "failed" }]);
  });

  it("decide with a Demo Pack: the brief is sent; a pack that is gone or broken means no brief, never a failed request", async () => {
    const briefs: unknown[] = [];
    const fetchFn = vi.fn(async (_u: string, init?: RequestInit) => {
      briefs.push(JSON.parse(String(init!.body)).systemInstruction.parts.length);
      return gemini(DRAW);
    });
    const packs = new PackStore();
    const d = { ...deps({ GEMINI_API_KEY: "k" }, fetchFn), packs };
    expect((await decideHandler(req({ ...CTX, pack: "chalkify" }), d)).status).toBe(200);
    expect((await decideHandler(req({ ...CTX, pack: "no-such-pack" }), d)).status).toBe(200);
    expect((await decideHandler(req({ ...CTX, pack: "chalkify" }), { ...d, packs: undefined })).status).toBe(200);
    expect(briefs).toEqual([2, 1, 1]);
    expect((await decideHandler(req({ ...CTX, pack: "../x" }), d)).status).toBe(400); // not a pack name at all
  });

  it("GET /api/demo/pack: the pack's product and keyterms, or why it failed", async () => {
    const get = (q: string, packs?: PackStore) => packHandler(new Request(`${URL_}?${q}`, { headers: { origin: "http://localhost:3000" } }), { limiter: new RateLimiter(100), ...(packs ? { packs } : {}) });
    const ok = await get("name=chalkify", new PackStore());
    const body = await ok.json();
    expect([ok.status, body.name, body.product, body.keyterms.includes("Deepgram")]).toEqual([200, "chalkify", "Chalkify", true]);
    // What the board's background motion needs: each part's names, and the brand colour.
    expect(body.names).toContainEqual({ label: "App server", aliases: ["server", "backend", "next js"] });
    expect(body.brand).toBe("#3B3FD8");
    expect(body.team).toBeNull(); // the sample pack has no team
    expect(body.closing).toMatchObject({ product: "Chalkify", cta: "Try Chalkify today", cues: ["scratch that", "try it"] });
    expect(body.opening).toMatchObject({ product: "Chalkify", problem: "slide decks", line: "Say it. See it.", next: { title: "How it listens" }, brand: "#3B3FD8" });
    // A pack with no system has no names; a part with no aliases has an empty list.
    const pack = (edit: (p: Record<string, any>) => void) => { // eslint-disable-line @typescript-eslint/no-explicit-any
      const p = JSON.parse(readFileSync("demo-packs/chalkify.json", "utf8"));
      edit(p);
      return new PackStore("/p", { mtime: async () => 1, readFile: async () => JSON.stringify(p) });
    };
    const bare = await (await get("name=bare", pack((p) => {
      delete p.system; delete p.flows; p.inventory = [];
      p.topics = p.topics.map(({ parts: _p, flow: _f, ...t }: Record<string, unknown>) => t);
    }))).json();
    expect([bare.names, bare.brand]).toEqual([[], "#3B3FD8"]);
    const plain = await (await get("name=plain", pack((p) => { delete p.system.parts[0].aliases; }))).json();
    expect(plain.names[0]).toEqual({ label: "Presenter", aliases: [] });
    const missing = await get("name=nope", new PackStore());
    expect([missing.status, (await missing.json()).error]).toEqual([404, "not_found"]);
    const badName = await get("name=../etc", new PackStore());
    expect([badName.status, (await badName.json()).error]).toEqual([400, "bad_name"]);
    expect((await get("", new PackStore())).status).toBe(400);
    const broken = await get("name=x", new PackStore("/p", { mtime: async () => 1, readFile: async () => "{}" }));
    const b = await broken.json();
    expect([broken.status, b.error, b.problems.length > 3]).toEqual([422, "bad_pack", true]);
    expect((await get("name=chalkify")).status).toBe(503);
    expect((await packHandler(new Request(`${URL_}?name=chalkify`, { headers: { origin: "https://evil.example" } }), { limiter: new RateLimiter(100), packs: new PackStore() })).status).toBe(403);
  });

  it("POST /api/board/research: notes for a topic, looked up once a day per topic; off without SearXNG; guarded", async () => {
    const notes = { topic: "Water", things: [{ label: "Sun" }, { label: "Sea" }], links: [], order: [], sources: [] };
    const research = vi.fn(async () => notes);
    let t = 0;
    const cache = new NotesCache(() => t);
    const env = { GEMINI_API_KEY: "g", SEARCH_URL: "http://s", SEARCH_KEY: "k" };
    const d = { env, fetchFn: vi.fn() as never, limiter: new RateLimiter(100), pool: new Pool(lanesFromEnv(env)), cache, research };
    const post = (body: unknown, dd = d) => researchHandler(req(body), dd);
    const ok = await post({ topic: "Water" });
    expect([ok.status, await ok.json()]).toEqual([200, { notes }]);
    expect(research).toHaveBeenCalledWith("Water", { searchUrl: "http://s", searchKey: "k", fetchFn: d.fetchFn, pool: d.pool });
    await post({ topic: " water " });
    expect(research).toHaveBeenCalledTimes(1); // same topic: from the cache
    t += 25 * 3600_000;
    await post({ topic: "Water" });
    expect(research).toHaveBeenCalledTimes(2); // a day later: looked up again
    research.mockResolvedValueOnce(null as never);
    expect(await (await post({ topic: "Nothing found" })).json()).toEqual({ notes: null });
    await post({ topic: "Nothing found" });
    expect(research).toHaveBeenCalledTimes(3); // "nothing found" is remembered too, for a while
    t += 11 * 60_000;
    await post({ topic: "Nothing found" });
    expect(research).toHaveBeenCalledTimes(4); // ...10 minutes only: it may have been a slow model, not nothing
    expect((await post({ topic: "x" })).status).toBe(400);
    expect((await post("{bad")).status).toBe(400);
    expect((await post({ topic: "Water" }, { ...d, env: { GEMINI_API_KEY: "g" } as typeof env })).status).toBe(503);
    expect((await post({ topic: "Water" }, { ...d, pool: new Pool([]) })).status).toBe(503);
    expect((await researchHandler(req({ topic: "Water" }, { origin: "https://evil.example" }), d)).status).toBe(403);
    // The real research by default: here SearXNG finds nothing, so there are no notes.
    const real = await researchHandler(req({ topic: "Quiet topic" }), { ...d, research: undefined, fetchFn: (async () => Response.json({ results: [] })) as never });
    expect(await real.json()).toEqual({ notes: null });
    // One Gemini pool per process, shared by decide and research.
    expect(sharedPool({ GEMINI_API_KEY: "g" })).toBe(sharedPool({}));
    // A full cache forgets its oldest topic.
    const small = new NotesCache(() => 0, 1000, 2);
    small.set("a", null); small.set("b", null); small.set("c", null);
    expect([small.get("a"), small.get("b"), small.get("c")]).toEqual([undefined, null, null]);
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
