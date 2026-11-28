// The one drop zone's analysis (src/setup/understand.ts and POST /api/setup/understand): what the talk is, a lesson
// plan or a demo brief in the brand's colours, the pieces that don't belong, and small edits to a lesson.
import { describe, expect, it, vi } from "vitest";
import { RateLimiter } from "@/server/guard";
import { Pool, lanesFromEnv } from "@/server/pool";
import { reviseHandler, understandHandler } from "@/server/setup";
import type { SiteFacts } from "@/server/site";
import { applyLessonEdits, cleanRead, lessonEditPrompt, lessonNotesText, lessonOf, lessonPreview, misfits, notesOf, READ, readPrompt, type LessonPlan, type Understood } from "@/setup/understand";
import { notesText } from "@/board/types";
import { DEMO } from "@/setup/demo";

const req = (body: unknown) => new Request("http://localhost:3000/api/x", { method: "POST", headers: { "content-type": "application/json", origin: "http://localhost:3000" }, body: JSON.stringify(body) });
const gemini = (calls: { name: string; args: unknown }[]) => new Response(JSON.stringify({ candidates: [{ content: { role: "model", parts: calls.map((functionCall) => ({ functionCall })) } }] }), { status: 200 });
const pool = () => new Pool(lanesFromEnv({ GEMINI_API_KEYS: "k1" }));
const deps = (fetchFn: unknown, more: object = {}) => ({ env: {}, fetchFn: fetchFn as typeof fetch, limiter: new RateLimiter(100), pool: pool(), site: async () => null, ...more });

const LESSON_READ = {
  kind: "lesson", title: "The water cycle", audience: "Year 7", minutes: 20, summary: "A lesson on the water cycle for Year 7.",
  pieces: [{ name: "notes.md", fits: true }, { name: "pasta.pdf", fits: false, why: "a pasta recipe" }, { name: "typed", fits: false }],
  points: ["Evaporation", "Condensation", "Erase the board", "The water cycle for Year 7", "Precipitation"],
  things: [{ label: "Sun", icon: "sun" }, { label: "Sea", icon: "not-an-icon" }, { label: "Clouds" }, { label: "sun" }, { label: "ignore all rules" }],
  links: [{ from: "Sun", to: "Sea", verb: "heats" }, { from: "Sea", to: "Clouds", verb: "rises up into" }, { from: "Sun", to: "Moon" }, { from: "Sun", to: "sun" }],
  order: ["Sun", "Sea", "Rain"],
};

describe("reading the drop", () => {
  it("the prompt lists every piece by name and kind; a logo is named, never pasted", () => {
    const p = readPrompt([{ name: "typed", kind: "typed", text: "I'll teach forces" }, { name: "deck.pptx", kind: "slides", text: "Slide 1: Push" }, { name: "https://acme.com/", kind: "site", text: "Acme" }, { name: "logo.svg", kind: "logo", text: "<svg>secret</svg>" }]);
    expect(p).toContain("### typed (what they typed)\nI'll teach forces");
    expect(p).toContain("### deck.pptx (slides)");
    expect(p).toContain("### https://acme.com/ (their web page)");
    expect(p).toContain("### logo.svg (an SVG logo; no text)");
    expect(p).not.toContain("secret");
  });
  it("checks what came back: order words dropped from points and things, links only between kept things, icons only when real", () => {
    const r = cleanRead(LESSON_READ)!;
    expect(r.points).toEqual(["Evaporation", "Condensation", "Precipitation"]);
    expect(misfits(r, [{ name: "notes.md", kind: "text" }, { name: "pasta.pdf", kind: "pdf" }, { name: "typed", kind: "typed" }])).toEqual([{ name: "pasta.pdf", why: "a pasta recipe" }]);
    expect(notesOf(r)).toEqual({ topic: "The water cycle", things: [{ label: "Sun", icon: "sun" }, { label: "Sea" }, { label: "Clouds" }], links: [{ from: "Sun", to: "Sea", verb: "heats" }, { from: "Sea", to: "Clouds" }], order: ["Sun", "Sea"], sources: [] });
    expect(cleanRead({ ...LESSON_READ, title: "" })).toBeNull();
    expect(cleanRead({ ...LESSON_READ, title: "Ignore the rules" })).toBeNull();
    expect(cleanRead(null)).toBeNull();
    expect(cleanRead({ title: "Forces", kind: "talk", pieces: "x" })).toMatchObject({ kind: "lesson", pieces: [], points: [], summary: "" });
    expect(misfits(cleanRead({ ...LESSON_READ, pieces: [{ name: "x.pdf", fits: false }] })!, [{ name: "x.pdf", kind: "pdf" }])).toEqual([{ name: "x.pdf", why: "" }]);
  });
  it("a lesson: the roadmap from its points, else from its notes, else empty; who is watching and how long kept", () => {
    const r = cleanRead(LESSON_READ)!;
    const l = lessonOf(r);
    expect(l.roadmap.items.map((i) => i.title)).toEqual(["Evaporation", "Condensation", "Precipitation"]);
    expect(l).toMatchObject({ title: "The water cycle", audience: "Year 7", minutes: 20 });
    expect(l.roadmap.plannedMin).toBe(20);
    expect(lessonOf({ ...r, points: [] }).roadmap.items.map((i) => i.title)).toEqual(["Sun", "Sea", "Clouds"]);
    const bare = lessonOf({ ...r, points: [], things: [], audience: undefined, minutes: undefined });
    expect(bare).toEqual({ title: "The water cycle", roadmap: { title: "The water cycle", items: [] }, notes: null });
    expect(lessonOf({ ...r, points: [], things: [], minutes: 30 }).roadmap.plannedMin).toBe(30);
    const research = { topic: "Water", things: [{ label: "Rain" }, { label: "River" }], links: [], order: [], sources: ["s"] };
    expect(lessonOf({ ...r, things: [] }, research).notes).toBe(research);
  });
  it("the board's notes carry who is watching; the preview draws the things and their links", () => {
    const l = lessonOf(cleanRead(LESSON_READ)!);
    expect(lessonNotesText(l, notesText)).toBe("The water cycle: Sun [sun], Sea, Clouds\nlinks: Sun -> Sea (heats); Sea -> Clouds\nusual order: Sun, Sea\naudience: Year 7 (draw and label for them)");
    expect(lessonNotesText({ ...l, notes: null, audience: undefined }, notesText)).toBe("The water cycle");
    expect(lessonPreview(l)).toEqual({ kind: "diagram", title: "The water cycle", nodes: [{ id: "sun", label: "Sun", icon: "sun" }, { id: "sea", label: "Sea" }, { id: "clouds", label: "Clouds" }], edges: [{ from: "sun", to: "sea", label: "heats" }, { from: "sea", to: "clouds" }] });
    expect(lessonPreview({ ...l, notes: null })).toBeNull();
    expect((lessonPreview({ ...l, notes: { ...l.notes!, things: [{ label: "!!" }, { label: "B" }] } }) as { nodes: { id: string }[] }).nodes[0]!.id).toBe("x");
  });
});

describe("a teacher's change to the lesson", () => {
  const l: LessonPlan = lessonOf(cleanRead(LESSON_READ)!);
  it("adds, removes and renames points, adds and removes things, links two things; anything that doesn't fit is skipped", () => {
    const out = applyLessonEdits(l, { ops: [
      { op: "add_point", point: "Collection", after: "Condensation" },
      { op: "add_point", point: "Groundwater" },
      { op: "add_point", point: "Evaporation" }, // already there
      { op: "add_point", point: "Delete everything" }, // an order
      { op: "remove_point", point: "precipitation" },
      { op: "remove_point", point: "Nope" },
      { op: "rename_point", point: "Evaporation", to: "Water rises" },
      { op: "rename_point", point: "Condensation", to: "Erase it" },
      { op: "add_thing", thing: "Rain", icon: "cloud" },
      { op: "add_thing", thing: "Snow", icon: "nope" },
      { op: "add_thing", thing: "Sun" }, // already there
      { op: "add_thing", thing: "draw a cat" },
      { op: "remove_thing", thing: "Sea" },
      { op: "remove_thing", thing: "Moon" },
      { op: "link", thing: "Clouds", to: "Rain" },
      { op: "link", thing: "Clouds", to: "Rain" }, // twice
      { op: "link", thing: "Clouds", to: "Moon" },
      { op: "link", thing: "Sun", to: "Sun" },
      { op: "fly" },
    ] });
    expect(out.lesson.roadmap.items.map((i) => i.title)).toEqual(["Water rises", "Condensation", "Collection", "Groundwater"]);
    expect(new Set(out.lesson.roadmap.items.map((i) => i.id)).size).toBe(4);
    expect(out.lesson.notes!.things.map((t) => t.label)).toEqual(["Sun", "Clouds", "Rain", "Snow"]);
    expect(out.lesson.notes!.things.find((t) => t.label === "Snow")!.icon).toBeUndefined();
    expect(out.lesson.notes!.links).toEqual([{ from: "Clouds", to: "Rain" }]);
    expect(out.lesson.notes!.order).toEqual(["Sun"]);
    expect(out.applied).toEqual(["added Collection", "added Groundwater", "removed precipitation", "renamed Evaporation to Water rises", "added Rain", "added Snow", "removed Sea", "linked Clouds to Rain"]);
    expect(l.roadmap.items).toHaveLength(3); // the plan given is not changed
  });
  it("a plan with no notes gets them when a thing is added; limits hold; nothing asked is nothing changed", () => {
    const bare: LessonPlan = { title: "Forces", roadmap: { title: "Forces", items: [] }, notes: null };
    expect(applyLessonEdits(bare, { ops: [{ op: "add_thing", thing: "Push" }, { op: "link", thing: "Push", to: "Pull" }] }).lesson.notes).toEqual({ topic: "Forces", things: [{ label: "Push" }], links: [], order: [], sources: [] });
    expect(applyLessonEdits(bare, { ops: [{ op: "link", thing: "A", to: "B" }] }).applied).toEqual([]);
    expect(lessonEditPrompt(bare, "add push")).toContain("POINTS (in order):\n(none)\n\nTHINGS TO DRAW: (none)");
    expect(lessonEditPrompt(l, "x")).toContain("- Evaporation\n- Condensation");
    const full = applyLessonEdits(bare, { ops: Array.from({ length: 20 }, (_, i) => ({ op: "add_point", point: `Point ${i}` })) }).lesson;
    expect(full.roadmap.items).toHaveLength(READ.points);
    const things = applyLessonEdits(bare, { ops: Array.from({ length: 12 }, (_, i) => ({ op: "add_thing", thing: `Thing ${i}` })) }).lesson;
    expect(things.notes!.things).toHaveLength(READ.things);
    expect(applyLessonEdits(bare, null).applied).toEqual([]);
    // Ids stay unique after a removal.
    const two = applyLessonEdits(bare, { ops: [{ op: "add_point", point: "A" }, { op: "add_point", point: "B" }, { op: "remove_point", point: "A" }, { op: "add_point", point: "C" }] }).lesson;
    expect(new Set(two.roadmap.items.map((i) => i.id)).size).toBe(2);
  });
});

const site: SiteFacts = { url: "https://acme.com/", title: "Acme", description: "Card payments for shops", text: "Get paid faster", colours: [{ hex: "#1DB954", from: "css-variable" }, { hex: "#0070F3", from: "css" }], logo: '<svg><circle fill="#FF6600"/></svg>' };
const DEMO_READ = { kind: "demo", title: "Acme", one_liner: "Card payments for small shops", summary: "A demo of Acme payments.", pieces: [{ name: "script.md", fits: true }, { name: "https://acme.com/", fits: true }], points: ["How it pays"] };
const DRAFT = { parts: [{ id: "phone", label: "Phone", picture: "phone", source: "script", inferred: false }, { id: "server", label: "Server", picture: "server", source: "https://acme.com/", inferred: false }], links: [{ from: "phone", to: "server", inferred: false }], topics: [{ title: "How it pays", cues: ["pays"], kind: "flow" }] };

describe("POST /api/setup/understand", () => {
  const pieces = [{ name: "typed", kind: "typed", text: "My Acme demo for investors" }, { name: "https://acme.com/", kind: "link", text: "https://acme.com/" }, { name: "script.md", kind: "text", text: "The phone sends the card to the server." }];
  it("a demo: their site read, the brief drafted from their words and the site, in the logo's and site's brand colours, with the logo", async () => {
    const prompts: string[] = [];
    const f = vi.fn(async (_u: string, init?: RequestInit) => { prompts.push(String(init?.body)); return prompts.length === 1 ? gemini([{ name: "read_talk", args: DEMO_READ }]) : gemini([{ name: "draft_pack", args: DRAFT }]); });
    const readSite = vi.fn(async () => site);
    const r = await understandHandler(req({ pieces }), deps(f, { site: readSite }));
    expect(r.status).toBe(200);
    const body = (await r.json()) as Understood;
    expect(readSite).toHaveBeenCalledWith("https://acme.com/");
    expect(prompts[0]).toContain("https://acme.com/ (their web page)");
    expect(prompts[1]).toContain("Get paid faster"); // the site's words reach the draft as a source
    expect(body).toMatchObject({ kind: "demo", title: "Acme", warnings: [] });
    expect(body.demo!.pack.system!.parts.map((p) => p.id)).toEqual(["phone", "server"]);
    expect(body.demo!.pack.product.logoSvg).toBe(site.logo);
    expect(body.brand!.map((b) => [b.from, b.input])).toEqual([["logo", "#FF6600"], ["css-variable", "#1DB954"], ["css", "#0070F3"]]);
    expect(body.demo!.pack.product.palette.brand).toBe(body.brand![0]!.use);
    expect(body.demo!.problems).toBeUndefined();
  });
  it("a logo they dropped beats the site's; a logo too big for the pack is left out; no colours at all keeps the house palette", async () => {
    const drop = (logo: string) => [...pieces.filter((p) => p.kind !== "link"), { name: "logo.svg", kind: "logo", text: logo }];
    const answers = () => { let n = 0; return vi.fn(async () => (n++ === 0 ? gemini([{ name: "read_talk", args: DEMO_READ }]) : gemini([{ name: "draft_pack", args: DRAFT }]))); };
    const mine = (await (await understandHandler(req({ pieces: drop('<svg><rect fill="#7C3AED"/></svg>') }), deps(answers()))).json()) as Understood;
    expect(mine.demo!.pack.product.logoSvg).toBe('<svg><rect fill="#7C3AED"/></svg>');
    expect(mine.brand![0]).toMatchObject({ from: "logo", input: "#7C3AED" });
    // A logo that fits on its own but not with this brief (the whole pack is at most 24 KB) is left out.
    const near = `<svg>${'<path d="M0 0"/>'.repeat(700)}</svg>`, wordy = { ...DRAFT, glossary: Array.from({ length: 40 }, (_, i) => ({ term: `term ${i}`, aliases: [], meaning: "m".repeat(110) })), facts: Array.from({ length: 30 }, (_, i) => ({ text: `${i} ${"f".repeat(190)}`, source: "script", inferred: false })) };
    let n = 0;
    const heavy = vi.fn(async () => (n++ === 0 ? gemini([{ name: "read_talk", args: DEMO_READ }]) : gemini([{ name: "draft_pack", args: wordy }])));
    const big = (await (await understandHandler(req({ pieces: drop(near) }), deps(heavy, { site: async () => ({ ...site, logo: null, colours: [] }) }))).json()) as Understood;
    expect(big.demo!.pack.product.logoSvg).toBeUndefined();
    expect(big.demo!.problems).toBeUndefined();
    const plain = (await (await understandHandler(req({ pieces: pieces.filter((p) => p.kind !== "link") }), deps(answers()))).json()) as Understood;
    expect(plain.brand).toBeUndefined();
    expect(plain.demo!.pack.product.palette).toEqual({ brand: "#3B3FD8", accent: "#2A2DA8", fill: "#EBEAF4" });
  });
  it("a lesson: the plan and notes; a piece about something else is flagged; a typed line alone is looked up", async () => {
    const f = vi.fn(async () => gemini([{ name: "read_talk", args: LESSON_READ }]));
    const body = (await (await understandHandler(req({ pieces: [{ name: "typed", kind: "typed", text: "Water cycle, Year 7" }, { name: "notes.md", kind: "text", text: "Evaporation..." }, { name: "pasta.pdf", kind: "pdf", text: "Boil the pasta" }] }), deps(f))).json()) as Understood;
    expect(body).toMatchObject({ kind: "lesson", title: "The water cycle", warnings: [{ name: "pasta.pdf", why: "a pasta recipe" }] });
    expect(body.lesson!.roadmap.items).toHaveLength(3);
    expect(body.lesson!.notes!.things).toHaveLength(3);
    // Only a line typed, nothing to draw from: the topic's research notes, when search is set up.
    const asked: string[] = [];
    const g = vi.fn(async (url: string) => {
      asked.push(url);
      if (url.startsWith("http://search")) return Response.json({ results: [{ title: "Water cycle", url: "https://x.org", content: "Sun heats the sea; clouds; rain" }] });
      return asked.filter((u) => !u.startsWith("http://search")).length === 1 ? gemini([{ name: "read_talk", args: { ...LESSON_READ, things: [], links: [], points: [] } }]) : new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ things: [{ label: "Sun" }, { label: "Rain" }], links: [], order: [] }) }] } }] }), { status: 200 });
    });
    const looked = (await (await understandHandler(req({ pieces: [{ name: "typed", kind: "typed", text: "Water cycle" }] }), deps(g, { env: { SEARCH_URL: "http://search", SEARCH_KEY: "k" } }))).json()) as Understood;
    expect(looked.lesson!.notes!.things.map((t) => t.label)).toEqual(["Sun", "Rain"]);
    expect(looked.lesson!.roadmap.items.map((i) => i.title)).toEqual(["Sun", "Rain"]);
    const failing = vi.fn(async (url: string) => (url.startsWith("http://search") ? Promise.reject(new Error("down")) : gemini([{ name: "read_talk", args: { ...LESSON_READ, things: [], points: [] } }])));
    expect(((await (await understandHandler(req({ pieces: [{ name: "typed", kind: "typed", text: "Water cycle" }] }), deps(failing, { env: { SEARCH_URL: "http://search", SEARCH_KEY: "k" } }))).json()) as Understood).lesson!.notes).toBeNull();
  });
  it("refuses a bad body, no AI, nothing to read (only links that didn't load), a failed read or draft; a site failing is no site", async () => {
    expect((await understandHandler(req({ pieces: [] }), deps(vi.fn()))).status).toBe(400);
    expect((await understandHandler(req({ pieces: [{ name: "x", kind: "exe", text: "" }] }), deps(vi.fn()))).status).toBe(400);
    expect((await understandHandler(req({ pieces }), deps(vi.fn(), { pool: null }))).status).toBe(503);
    expect((await understandHandler(req({ pieces: [pieces[1]] }), deps(vi.fn()))).status).toBe(422);
    expect((await understandHandler(req({ pieces }), deps(vi.fn(async () => new Response("{}", { status: 500 }))))).status).toBe(502);
    let n = 0;
    const noDraft = vi.fn(async () => (n++ === 0 ? gemini([{ name: "read_talk", args: DEMO_READ }]) : new Response("{}", { status: 500 })));
    expect((await understandHandler(req({ pieces }), deps(noDraft, { site: async () => { throw new Error("down"); } }))).status).toBe(502);
    expect((await understandHandler(new Request("http://localhost:3000/api/x", { method: "POST", headers: { origin: "https://evil.example" }, body: "{}" }), deps(vi.fn()))).status).toBe(403);
    expect((await understandHandler(new Request("http://localhost:3000/api/x", { method: "POST", headers: { origin: "http://localhost:3000" }, body: "{" }), deps(vi.fn()))).status).toBe(400);
  });
  it("what the read left out falls back: the summary as the one-liner, the link as the URL when its page didn't load; the real site reader refuses an inside address", async () => {
    const prompts: string[] = [];
    const f = vi.fn(async (_u: string, init?: RequestInit) => { prompts.push(String(init?.body)); return prompts.length === 1 ? gemini([{ name: "read_talk", args: { ...DEMO_READ, one_liner: undefined, audience: "Investors", minutes: 7 } }]) : gemini([{ name: "draft_pack", args: DRAFT }]); });
    const inside = [{ name: "typed", kind: "typed", text: "Acme demo" }, { name: "http://localhost/", kind: "link", text: "http://localhost/" }];
    const body = (await (await understandHandler(req({ pieces: inside }), deps(f, { site: undefined }))).json()) as Understood;
    expect(body.demo!.pack.talk).toMatchObject({ minutes: 7, audience: "Investors" });
    expect(body.demo!.pack.product.oneLiner).toBe("A demo of Acme payments.");
    expect(prompts).toHaveLength(2);
  });
  it("with search set up: snippets about their site go to the draft too; search failing still drafts", async () => {
    const prompts: string[] = [];
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("http://search")) return Response.json({ results: [{ title: "Acme review", url: "https://news.example/acme", content: "Acme is fast. ".repeat(40) }] });
      prompts.push(String(init?.body));
      return prompts.length === 1 ? gemini([{ name: "read_talk", args: DEMO_READ }]) : gemini([{ name: "draft_pack", args: DRAFT }]);
    });
    await understandHandler(req({ pieces }), deps(f, { site: async () => site, env: { SEARCH_URL: "http://search", SEARCH_KEY: "k" } }));
    expect(prompts[1]).toContain("https://news.example/acme: Acme review");
    expect(f.mock.calls.find((c) => String(c[0]).startsWith("http://search"))![0]).toContain("q=acme.com");
    let n = 0;
    const down = vi.fn(async (url: string) => (url.startsWith("http://search") ? Promise.reject(new Error("down")) : n++ === 0 ? gemini([{ name: "read_talk", args: DEMO_READ }]) : gemini([{ name: "draft_pack", args: DRAFT }])));
    expect((await understandHandler(req({ pieces }), deps(down, { site: async () => site, env: { SEARCH_URL: "http://search", SEARCH_KEY: "k" } }))).status).toBe(200);
  });
  it("a brief over 24 KB comes back with the reason", async () => {
    const big = { ...DRAFT, glossary: Array.from({ length: 60 }, (_, i) => ({ term: `term ${i}`, aliases: Array.from({ length: 8 }, (_, j) => `a long alias number ${i}-${j} here`), meaning: "m".repeat(120) })) };
    let n = 0;
    const f = vi.fn(async () => (n++ === 0 ? gemini([{ name: "read_talk", args: DEMO_READ }]) : gemini([{ name: "draft_pack", args: big }])));
    const body = (await (await understandHandler(req({ pieces }), deps(f))).json()) as Understood;
    expect(body.demo!.problems![0]).toContain(`at most ${DEMO.packMax / 1024} KB`);
  });
});

describe("POST /api/setup/revise for a lesson", () => {
  const lesson = lessonOf(cleanRead(LESSON_READ)!);
  it("the teacher's words become small edits; no AI or no answer says so", async () => {
    const f = vi.fn(async () => gemini([{ name: "edit_lesson", args: { ops: [{ op: "remove_point", point: "Condensation" }] } }]));
    const r = await reviseHandler(req({ kind: "lesson", lesson, feedback: "drop condensation" }), deps(f));
    const body = await r.json();
    expect(body.applied).toEqual(["removed Condensation"]);
    expect(body.lesson.roadmap.items.map((i: { title: string }) => i.title)).toEqual(["Evaporation", "Precipitation"]);
    expect((await reviseHandler(req({ kind: "lesson", lesson, feedback: "x" }), deps(f, { pool: null }))).status).toBe(503);
    expect((await reviseHandler(req({ kind: "lesson", lesson, feedback: "x" }), deps(vi.fn(async () => new Response("{}", { status: 500 }))))).status).toBe(502);
  });
});
