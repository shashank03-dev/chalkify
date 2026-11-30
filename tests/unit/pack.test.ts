import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { KEYTERMS } from "@/board/asr";
import { briefOf, checkPack, contrast, fitPlan, heardWith, KEYTERM_BUDGET, keytermsOf, keytermTokens, withWords, openingCuesOf, PAPER, teamCuesOf, closingCuesOf, pictureExists, type DemoPack } from "@/demo/pack";
import type { Plan } from "@/board/plan";
import { packFile, PackStore } from "@/server/packs";

const SAMPLE = JSON.parse(readFileSync("demo-packs/chalkify.json", "utf8")) as DemoPack;
const sample = () => structuredClone(SAMPLE);
const problems = (raw: unknown) => {
  const c = checkPack(raw);
  return c.ok ? [] : c.problems;
};

describe("Demo Pack checks", () => {
  it("the sample pack (this product, every fact from a file in the repo) loads clean", () => {
    expect(problems(sample())).toEqual([]);
  });

  it("a malformed pack lists every schema problem with its place, and unknown keys are refused", () => {
    expect(problems(null)).toEqual(["pack: Invalid input: expected object, received null"]);
    const p = sample() as unknown as Record<string, unknown>;
    p.schema = 2;
    (p.product as Record<string, unknown>).palette = { brand: "blue", fill: "#FFFFFF" };
    p.extra = true;
    const out = problems(p);
    expect(out.some((x) => x.startsWith("schema:"))).toBe(true);
    expect(out.some((x) => x.startsWith("product.palette.brand:") && x.includes("#RRGGBB"))).toBe(true);
    expect(out.some((x) => x.includes("extra"))).toBe(true);
  });

  it("cross-checks: duplicate ids, missing groups, parts, flows and facts, links to self, flow steps without a link, label budget, pictures", () => {
    const p = sample();
    const sys = p.system!;
    sys.parts.push({ ...sys.parts[0]!, label: "A label far too long for a board" }); // duplicate id "presenter"
    sys.parts[1]!.group = "nowhere";
    sys.parts[2]!.picture = "whiteboard"; // not drawable yet
    sys.links.push({ from: "browser", to: "ghost" }, { from: "board", to: "board" });
    p.flows![0]!.path = ["presenter", "gemini", "ghost"];
    p.topics.find((t) => t.id === "listen")!.parts = ["ghost"];
    p.topics.find((t) => t.id === "listen")!.flow = "nope";
    p.topics.find((t) => t.id === "decide")!.facts = ["missing"];
    p.topics.push({ ...p.topics[0]! }); // duplicate topic id
    p.flows!.push({ ...p.flows![0]!, path: ["presenter", "browser"] }); // duplicate flow id
    p.facts.push({ ...p.facts[0]! }, { id: "guess", text: "Probably 10,000 users.", source: "a guess", kind: "inferred", approved: false });
    sys.parts[3]!.facts = ["guess"];
    sys.groups.push({ id: "room", label: "Again" });
    const out = problems(p);
    for (const want of [
      'system.parts: id "presenter" is used twice',
      'system.groups: id "room" is used twice',
      'topics: id "what" is used twice',
      'flows: id "voice" is used twice',
      'facts: id "asr" is used twice',
      'system.parts.browser: group "nowhere" does not exist',
      'system.parts.deepgram: picture "whiteboard" does not exist; use the closest existing picture and list the missing one in inventory as needed',
      'system.parts.presenter: label "A label far too long for a board" is over the text budget (3 words, 24 characters)',
      'system.links: part "ghost" does not exist',
      'system.links: "board" links to itself',
      'flows.voice: part "ghost" does not exist',
      'flows.voice: no link between "presenter" and "gemini"',
      'topics.listen: part "ghost" does not exist',
      'topics.listen: flow "nope" does not exist',
      'topics.decide: fact "missing" does not exist',
      'system.parts.server: fact "guess" is inferred and not approved by the presenter',
    ]) expect(out, want).toContain(want);
  });

  it("inventory must say the truth about each picture; brand, accent and ring colours must stand out on the paper", () => {
    const p = sample();
    p.inventory = [{ picture: "whiteboard", status: "exists" }, { picture: "person", status: "needed" }];
    p.product.palette = { brand: "#FFE600", accent: "#F5F5F5", fill: "#FFFFFF", ring: "#E5484D" };
    expect(problems(p)).toEqual([
      'inventory: "whiteboard" is marked exists but is not a doodle or icon',
      'inventory: "person" is marked needed but already exists',
      expect.stringMatching(/^product\.palette\.brand: #FFE600 is too light on the paper \(contrast 1\.\d\d, needs 3\)$/),
      expect.stringMatching(/^product\.palette\.accent: #F5F5F5 is too light/),
    ]);
    expect(contrast("#000000", "#FFFFFF")).toBeCloseTo(21);
    expect(contrast("#FFFFFF", "#000000")).toBeCloseTo(21);
    expect(contrast(PAPER, PAPER)).toBe(1);
  });

  it("a pack with no system, flows or team is fine", () => {
    const p = sample();
    delete p.system;
    delete p.flows;
    p.topics = p.topics.map(({ parts: _p, flow: _f, ...t }) => t);
    expect(problems(p)).toEqual([]);
    expect(pictureExists("water-cycle")).toBe(true);
    expect(pictureExists("crown")).toBe(true);
    expect(pictureExists("server")).toBe(true);
    expect(pictureExists("whiteboard")).toBe(false);
  });
});

describe("the opening's words", () => {
  it("the problem and tagline are written big, so they keep to the text budget", () => {
    const p = sample();
    p.talk.problem = "four words is too many";
    p.talk.opening = "Say it and see it right away";
    expect(problems(p)).toEqual([
      'talk.problem: "four words is too many" is over the text budget (3 words)',
      'talk.opening: "Say it and see it right away" is over the text budget (5 words)',
    ]);
  });
  it("what the page needs: name, problem, tagline and its other cues, the first topic of the talk proper, brand and logo", () => {
    expect(openingCuesOf(sample())).toEqual({
      product: "Chalkify", saidAs: "chalk if eye", problem: "slide decks", line: "Say it. See it.",
      lineCues: ["say it see it"], // "this is chalkify" names the product: that is the name step, not the tagline
      next: { title: "How it listens", cues: ["it listens", "speech to text"] }, brand: "#3B3FD8",
    });
    const p = sample();
    delete p.product.saidAs; delete p.talk.problem; delete p.talk.opening;
    p.product.logoSvg = "<svg/>";
    p.topics = p.topics.map((t) => ({ ...t, expect: ["opening"] }));
    expect(openingCuesOf(p)).toEqual({ product: "Chalkify", lineCues: expect.any(Array), brand: "#3B3FD8", logo: "<svg/>" });
  });
});

describe("the team", () => {
  it("roles keep to the label budget and photos are web addresses or site paths", () => {
    const p = sample();
    p.team = [{ name: "Asha", role: "principal staff software engineer", photo: "javascript:alert(1)" }, { name: "Ben", role: "design", photo: "/team/ben.jpg" }];
    expect(problems(p)).toEqual([
      'team.Asha: role "principal staff software engineer" is over the text budget (3 words)',
      'team.Asha: photo "javascript:alert(1)" must be a web address (https://...) or a path on the site (/team/asha.jpg)',
    ]);
    delete p.team;
    expect(problems(p)).toEqual([]); // a team is optional
  });
  it("what the page needs: the product, brand, logo and the team; none without a team", () => {
    const p = sample();
    expect(teamCuesOf(p)).toBeNull();
    p.team = [{ name: "Asha Rao", role: "engineer" }];
    p.product.logoSvg = "<svg/>";
    expect(teamCuesOf(p)).toEqual({ product: "Chalkify", brand: "#3B3FD8", logo: "<svg/>", members: [{ name: "Asha Rao", role: "engineer" }] });
    delete p.product.logoSvg;
    expect(teamCuesOf(p)).not.toHaveProperty("logo");
    p.team = [];
    expect(teamCuesOf(p)).toBeNull();
  });
});

describe("the closing", () => {
  it("the call to action keeps to the heading budget", () => {
    const p = sample();
    p.talk.cta = "Go and try Chalkify for free today";
    expect(problems(p)).toEqual(['talk.cta: "Go and try Chalkify for free today" is over the text budget (5 words)']);
  });
  it("what the page needs: the call to action, the closing cues and every topic with its part of the talk; none without a call to action", () => {
    expect(closingCuesOf(sample())).toEqual({
      product: "Chalkify", brand: "#3B3FD8", cta: "Try Chalkify today", cues: ["scratch that", "try it"],
      topics: [
        { title: "What Chalkify is", cues: ["this is chalkify", "say it see it"], part: "opening" },
        { title: "How it listens", cues: ["it listens", "speech to text"], part: "talk" },
        { title: "How it decides", cues: ["the model decides", "what to draw"], part: "talk" },
        { title: "Undo and try it", cues: ["scratch that", "try it"], part: "closing" },
      ],
    });
    const p = sample();
    p.product.logoSvg = "<svg/>";
    expect(closingCuesOf(p)!.logo).toBe("<svg/>");
    delete p.talk.cta;
    expect(closingCuesOf(p)).toBeNull();
  });
});

describe("the DEMO BRIEF", () => {
  it("carries the demo's rules, product, parts with pictures, links, flows, topics, team, glossary and usable facts", () => {
    const p = sample();
    p.team = [{ name: "Asha Rao", role: "engineer" }, { name: "Ben" }];
    p.facts.push({ id: "guess", text: "Probably 10,000 users.", source: "a guess", kind: "inferred", approved: false }, { id: "ok", text: "Runs in any modern browser.", source: "intake", kind: "inferred", approved: true });
    const b = briefOf(p);
    expect(b.startsWith("DEMO BRIEF: this is a product demo.")).toBe(true);
    for (const s of ["nothing here is on the board until the presenter says it", "diagram node id = the part id, icon = its picture",
      'PRODUCT: Chalkify (said "chalk if eye"): A whiteboard that listens', "Audience: developers (sample pack).",
      "- deepgram: Deepgram [mic] Cloud services: turns speech into text | speech to text, deep gram",
      "LINKS: presenter -> browser (speaks); browser -> deepgram (audio)", "- From voice to drawing: presenter -> browser -> server -> gemini | cues: what happens when I speak",
      "TOPICS (talk order): What Chalkify is; How it listens; How it decides; Undo and try it", "TEAM: Asha Rao (engineer); Ben", "- TEAM: the board draws each teammate itself as they are named",
      "GLOSSARY: Chalkify (chalk if eye, chalkified, chalk a fly): this product", "Runs in any modern browser."]) expect(b).toContain(s);
    expect(b).toContain('- CLOSING: the board draws the closing itself (a recap, the call to action "Try Chalkify today", the name).');
    expect(b).toContain('- OPENING: the board writes the opening itself (the problem "slide decks", the name "Chalkify", the tagline "Say it. See it.", "Up next: <first topic>"). Never write, draw or picture any of them');
    const plain = sample();
    delete plain.talk.problem; delete plain.talk.opening; delete plain.talk.cta;
    expect(briefOf(plain)).not.toContain("CLOSING");
    expect(briefOf(plain)).toContain('- OPENING: the board writes the opening itself (the name "Chalkify", "Up next: <first topic>").');
    expect(b).not.toContain("10,000"); // an inferred fact nobody approved never reaches the model
  });

  it("leaves out what a pack does not have", () => {
    const p = sample();
    delete p.system;
    delete p.flows;
    delete p.team;
    delete p.product.saidAs;
    p.topics = [];
    p.glossary = [];
    p.facts = [];
    const b = briefOf(p);
    for (const s of ["\nPARTS (", "\nLINKS:", "\nFLOWS:", "\nTOPICS (", "\nTEAM:", "\nGLOSSARY:", "\nFACTS:", "(said"]) expect(b).not.toContain(s);
    const q = sample();
    q.system!.links = [];
    q.system!.parts = q.system!.parts.map(({ group: _g, does: _d, aliases: _a, ...x }) => x);
    q.flows![0]!.cues = [];
    q.glossary = [{ term: "Chalkify", aliases: [], meaning: "this product" }];
    const c = briefOf(q);
    expect(c).toContain("- presenter: Presenter [person]\n");
    expect(c).toContain("- From voice to drawing: presenter -> browser -> server -> gemini\n");
    expect(c).toContain("GLOSSARY: Chalkify: this product");
    expect(c).not.toContain("\nLINKS:");
    q.system!.links = [{ from: "presenter", to: "browser" }];
    expect(briefOf(q)).toContain("LINKS: presenter -> browser\n");
    // Keyterms from a bare pack: no spoken form, team or system.
    const bare = sample();
    delete bare.product.saidAs;
    delete bare.system;
    delete bare.team;
    bare.glossary = [];
    expect(keytermsOf(bare, ["zoom in"])).toEqual(["zoom in", "Chalkify"]);
    expect(keytermsOf(q, [])).toContain("Presenter");
  });
});

describe("keyterms for speech recognition", () => {
  it("the board's orders first, then product, team, glossary and part names, once each", () => {
    const p = sample();
    p.team = [{ name: "Asha Rao", saidAs: "ah sha" }, { name: "Ben" }];
    const k = keytermsOf(p, KEYTERMS);
    expect(k.slice(0, KEYTERMS.length)).toEqual([...KEYTERMS]);
    // The product here is the board's own name, already the first keyterm: not sent twice.
    expect(KEYTERMS[0]).toBe("Chalkify");
    expect(k.filter((t) => t === "Chalkify")).toHaveLength(1);
    expect(k.slice(KEYTERMS.length, KEYTERMS.length + 5)).toEqual(["chalk if eye", "Asha Rao", "ah sha", "Ben", "chalkified"]);
    expect(k).toContain("App server");
    expect(k.filter((t) => t.toLowerCase() === "deepgram")).toHaveLength(1);
  });
  it("never past the budget (Deepgram's 500-token cap can stop the stream), whatever the pack holds", () => {
    const p = sample();
    p.glossary = Array.from({ length: 60 }, (_, i) => ({ term: `Termnumber${i} longword`, aliases: ["alias one", "alias two"], meaning: "x" }));
    const k = keytermsOf(p, KEYTERMS);
    expect(k.reduce((n, t) => n + keytermTokens(t), 0)).toBeLessThanOrEqual(KEYTERM_BUDGET);
    expect(k.slice(0, KEYTERMS.length)).toEqual([...KEYTERMS]);
    expect(keytermTokens("zoom in")).toBe(4);
  });
});

describe("loading packs from demo-packs/", () => {
  it("only plain names, and never a path outside the folder", () => {
    expect(packFile("chalkify", "/x/demo-packs")).toBe("/x/demo-packs/chalkify.json");
    for (const bad of ["../secrets", "..", "a/b", "/etc/passwd", "Chalkify", "", "x".repeat(61), "%2e%2e", "a\0b", ".env"]) expect(packFile(bad, "/x/demo-packs"), bad).toBeNull();
  });

  it("loads the real sample, then answers from cache until the file changes; missing, broken and bad packs say why", async () => {
    const real = new PackStore();
    const r = await real.load("chalkify");
    expect(r.ok && r.brief.startsWith("DEMO BRIEF") && r.keyterms.includes("Deepgram")).toBe(true);
    expect(await new PackStore().load("../package")).toEqual({ ok: false, status: 400, problems: ["pack name: lowercase letters, digits and dashes only"] });
    expect(await real.load("no-such-pack")).toEqual({ ok: false, status: 404, problems: ['no pack named "no-such-pack" in demo-packs/'] });

    let mtime = 1, body = JSON.stringify(SAMPLE);
    const fs = { mtime: vi.fn(async () => mtime), readFile: vi.fn(async () => body) };
    const store = new PackStore("/packs", fs);
    expect((await store.load("demo")).ok).toBe(true);
    await store.load("demo");
    expect(fs.readFile).toHaveBeenCalledTimes(1); // same file on disk: cached
    mtime = 2;
    body = "{ not json";
    const broken = await store.load("demo");
    expect(broken.ok === false && broken.status === 422 && broken.problems[0]!.startsWith("demo.json is not valid JSON")).toBe(true);
    mtime = 3;
    body = JSON.stringify({ ...SAMPLE, schema: 9 });
    const bad = await store.load("demo");
    expect(bad.ok === false && bad.status === 422 && bad.problems.some((x) => x.startsWith("schema:"))).toBe(true);
    expect(fs.readFile).toHaveBeenCalledTimes(3);
  });
});

describe("fitting a plan to the pack", () => {
  const plan = (...steps: Plan["steps"]): Plan => ({ heard: "", plan: "", sure: 0.9, steps });
  it("a part drawn without its picture, under another id or another spelling becomes the prepared part; its arrows follow", () => {
    const p = sample();
    const out = fitPlan(plan(
      { do: "draw", item: { kind: "diagram", title: "Flow", nodes: [{ id: "presenter", label: "presenter" }, { id: "b", label: "the app" }, { id: "x", label: "Something else" }], edges: [{ from: "presenter", to: "b" }, { from: "b", to: "x" }] } },
      { do: "add_to", target: { id: "s1" }, nodes: [{ id: "dg", label: "Deep Gram", color: "blue" }], edges: [{ from: "b", to: "dg" }, { from: "browser", to: "dg", label: "audio" }] },
      { do: "draw", item: { kind: "note", style: "text", text: "hi" } },
    ), p, "the presenter, the app and deepgram");
    expect(out.steps[0]).toEqual({ do: "draw", item: { kind: "diagram", title: "Flow", nodes: [{ id: "presenter", label: "Presenter", icon: "person", group: "In the room" }, { id: "browser", label: "Browser", icon: "browser", group: "In the room" }, { id: "x", label: "Something else" }], edges: [{ from: "presenter", to: "browser" }, { from: "browser", to: "x" }] } });
    expect(out.steps[1]).toEqual({ do: "add_to", target: { id: "s1" }, nodes: [{ id: "deepgram", label: "Deepgram", icon: "mic", color: "blue", group: "Cloud services" }], edges: [{ from: "browser", to: "deepgram" }, { from: "browser", to: "deepgram", label: "audio" }] });
    expect(out.steps[2]).toEqual({ do: "draw", item: { kind: "note", style: "text", text: "hi" } });
  });
  it("two nodes that are the same part become one; a doodle picture is not put on a node; no system leaves the plan as it was", () => {
    const p = sample();
    p.system!.parts[5]!.picture = "water-cycle";
    const out = fitPlan(plan({ do: "draw", item: { kind: "diagram", title: "T", nodes: [{ id: "board", label: "Board" }, { id: "wb", label: "whiteboard" }, { id: "s", label: "server" }], edges: [{ from: "board", to: "wb" }, { from: "wb", to: "s" }] } }), p, "the board and the app server");
    expect(out.steps[0]).toEqual({ do: "draw", item: { kind: "diagram", title: "T", nodes: [{ id: "board", label: "Board", group: "In the room" }, { id: "server", label: "App server", icon: "server", group: "Our server" }], edges: [{ from: "board", to: "server" }] } });
    // A part with no group is drawn outside every zone.
    const loose = sample();
    delete loose.system!.parts[3]!.group; // server
    expect(fitPlan(plan({ do: "draw", item: { kind: "diagram", title: "T", nodes: [{ id: "s", label: "server" }], edges: [] } }), loose, "the server").steps[0]).toEqual(
      { do: "draw", item: { kind: "diagram", title: "T", nodes: [{ id: "server", label: "App server", icon: "server" }], edges: [] } });
    const bare = sample();
    delete bare.system;
    const same = plan({ do: "draw", item: { kind: "diagram", title: "T", nodes: [{ id: "a", label: "A" }], edges: [] } });
    expect(fitPlan(same, bare, "")).toEqual(same);
  });
  it("a prepared part nobody named is never drawn, even in a whole new diagram; things outside the pack are left to the plan check", () => {
    const p = sample();
    const out = fitPlan(plan(
      { do: "draw", item: { kind: "diagram", title: "How it works", nodes: [{ id: "presenter", label: "Presenter" }, { id: "browser", label: "Browser" }, { id: "gemini", label: "Gemini" }, { id: "mic", label: "Microphone" }], edges: [{ from: "presenter", to: "browser" }, { from: "browser", to: "gemini" }] } },
      { do: "add_to", target: { id: "s1" }, nodes: [{ id: "server", label: "App server" }], edges: [{ from: "browser", to: "server" }] },
      { do: "draw", item: { kind: "diagram", title: "Only unnamed", nodes: [{ id: "board", label: "Board" }], edges: [] } },
    ), p, "the presenter talks to the browser with a microphone");
    expect(out.steps).toEqual([
      { do: "draw", item: { kind: "diagram", title: "How it works", nodes: [{ id: "presenter", label: "Presenter", icon: "person", group: "In the room" }, { id: "browser", label: "Browser", icon: "browser", group: "In the room" }, { id: "mic", label: "Microphone" }], edges: [{ from: "presenter", to: "browser" }] } },
    ]);
  });

  describe("prepared arrows the model left out", () => {
    const said = "When I speak, the browser streams my voice to Deepgram, the app server sends the words to Gemini, and Gemini decides what to draw.";
    const four = [{ id: "browser", label: "Browser", icon: "browser", group: "In the room" }, { id: "deepgram", label: "Deepgram", icon: "mic", group: "Cloud services" }, { id: "server", label: "App server", icon: "server", group: "Our server" }, { id: "gemini", label: "Gemini", icon: "chip", group: "Cloud services" }];
    it("a diagram drawn with no arrows (a real Gemini answer) gets the pack's links, one per pair, first direction in the pack", () => {
      const out = fitPlan(plan({ do: "draw", item: { kind: "diagram", title: "How Chalkify works", nodes: four, edges: [] } }), sample(), said);
      expect(out.steps[0]).toEqual({ do: "draw", item: { kind: "diagram", title: "How Chalkify works", nodes: four, edges: [
        { from: "browser", to: "deepgram", label: "audio" }, { from: "browser", to: "server", label: "words" }, { from: "server", to: "gemini", label: "asks" },
      ] } });
    });
    it("an arrow the model drew is kept as it is, and never doubled the other way round", () => {
      const out = fitPlan(plan({ do: "draw", item: { kind: "diagram", title: "T", nodes: four, edges: [{ from: "gemini", to: "server" }, { from: "deepgram", to: "browser", label: "text" }] } }), sample(), said);
      expect(out.steps[0]!.do === "draw" && out.steps[0].item.kind === "diagram" && out.steps[0].item.edges).toEqual([
        { from: "gemini", to: "server" }, { from: "deepgram", to: "browser", label: "text" }, { from: "browser", to: "server", label: "words" },
      ]);
    });
    it("never an arrow to a part nobody named, or between nodes that are not prepared parts; a link with no label has none", () => {
      const p = sample();
      delete p.system!.links[0]!.label; // presenter -> browser
      const out = fitPlan(plan({ do: "draw", item: { kind: "diagram", title: "T", nodes: [{ id: "presenter", label: "Presenter" }, { id: "browser", label: "Browser" }, { id: "gemini", label: "Gemini" }, { id: "mic", label: "Mic" }], edges: [] } }), p, "the presenter talks to the browser with a mic");
      expect(out.steps[0]!.do === "draw" && out.steps[0].item.kind === "diagram" && out.steps[0].item.edges).toEqual([{ from: "presenter", to: "browser" }]);
    });
    it("add_to links a new part to the parts already in that diagram (on the board or drawn earlier in the plan), never old to old", () => {
      const board = [{ id: "s1", kind: "diagram" as const, title: "T", parts: [{ id: "browser", label: "Browser" }, { id: "deepgram", label: "Deepgram" }] }];
      const grow = fitPlan(plan({ do: "add_to", target: { id: "s1" }, nodes: [{ id: "server", label: "App server" }, { id: "gemini", label: "Gemini" }], edges: [] }), sample(), said, board);
      expect(grow.steps[0]).toEqual({ do: "add_to", target: { id: "s1" }, nodes: [four[2], four[3]], edges: [{ from: "browser", to: "server", label: "words" }, { from: "server", to: "gemini", label: "asks" }] });
      // A node the diagram already has, sent again, counts as old: no arrow is added for it.
      expect(fitPlan(plan({ do: "add_to", target: { id: "s1" }, nodes: [{ id: "browser", label: "Browser" }], edges: [] }), sample(), said, board).steps).toEqual([
        { do: "add_to", target: { id: "s1" }, nodes: [four[0]], edges: [] },
      ]);
      // Same plan: draw with a ref, then grow it. An unknown target only links the new parts to each other.
      const same = fitPlan(plan(
        { do: "draw", ref: "d", item: { kind: "diagram", title: "T", nodes: [{ id: "browser", label: "Browser" }], edges: [] } },
        { do: "add_to", target: { ref: "d" }, nodes: [{ id: "deepgram", label: "Deepgram" }], edges: [] },
        { do: "add_to", target: { ref: "nope" }, nodes: [{ id: "server", label: "App server" }, { id: "gemini", label: "Gemini" }], edges: [] },
        { do: "add_to", target: { id: "gone" }, nodes: [{ id: "x", label: "X" }], edges: [] },
      ), sample(), said);
      expect(same.steps.slice(1)).toEqual([
        { do: "add_to", target: { ref: "d" }, nodes: [four[1]], edges: [{ from: "browser", to: "deepgram", label: "audio" }] },
        { do: "add_to", target: { ref: "nope" }, nodes: [four[2], four[3]], edges: [{ from: "server", to: "gemini", label: "asks" }] },
        { do: "add_to", target: { id: "gone" }, nodes: [{ id: "x", label: "X" }], edges: [] },
      ]);
    });
  });

  describe("a line about parts already drawn (seen live: 'Gemini answers with tool calls, and the server sends that plan back' drew nothing)", () => {
    const sys = { id: "s1", kind: "diagram" as const, title: "T", parts: ["presenter", "browser", "deepgram", "server", "gemini"].map((id) => ({ id, label: id })), links: [{ from: "browser", to: "server" }, { from: "server", to: "gemini" }] };
    const fresh = "Gemini answers with tool calls, and the server sends that plan back to the browser.";
    const toolCalls = { from: "gemini", to: "server", label: "tool calls" }, back = { from: "server", to: "browser", label: "plan" };
    it("the prepared arrows between parts this line names are added to the newest system diagram, even when the model answered nothing", () => {
      const out = fitPlan({ heard: "", plan: "", sure: 0.3, steps: [] }, sample(), fresh, [{ ...sys, id: "old" }, sys], fresh);
      expect(out.steps).toEqual([{ do: "add_to", target: { id: "s1" }, nodes: [], edges: [toolCalls, back] }]); // the way there is drawn already; these are the way back
      expect(out.sure).toBe(0.9); // what was said, not a guess
    });
    it("only parts named in this line (not earlier ones), both in the diagram, arrows it doesn't have; the model's own arrows count", () => {
      const p = sample();
      expect(fitPlan(plan(), p, `${fresh} The presenter speaks.`, [sys], "The server, again.").steps).toEqual([]); // one part in this line
      const noGemini = { ...sys, parts: sys.parts.filter((x) => x.id !== "gemini") };
      expect(fitPlan(plan(), p, fresh, [noGemini], fresh).steps).toEqual([{ do: "add_to", target: { id: "s1" }, nodes: [], edges: [back] }]); // Gemini isn't drawn
      const theirs = fitPlan({ ...plan({ do: "add_to", target: { id: "s1" }, nodes: [], edges: [{ from: "gemini", to: "server" }] }), sure: 0.7 }, p, fresh, [sys], fresh);
      expect(theirs.steps).toEqual([{ do: "add_to", target: { id: "s1" }, nodes: [], edges: [{ from: "gemini", to: "server" }] }, { do: "add_to", target: { id: "s1" }, nodes: [], edges: [back] }]);
      expect(theirs.sure).toBe(0.7); // the model's own sureness stands
      expect(fitPlan(plan(), p, fresh, [{ ...sys, links: [...sys.links, toolCalls, back] }], fresh).steps).toEqual([]); // all there
      expect(fitPlan(plan(), p, fresh, [{ id: "h", kind: "doodle", title: "Heart", parts: [{ id: "aorta", label: "aorta" }] }], fresh).steps).toEqual([]); // no system diagram
      expect(fitPlan(plan(), p, fresh, [sys]).steps).toEqual([]); // no line given
      // The newest diagram with the pack's parts (one without parts is skipped); one that doesn't list arrows has none;
      // the model's arrows on other diagrams don't count; a prepared link with no label gets none.
      const { links: _l, ...bare } = sys;
      delete p.system!.links.find((l) => l.from === "gemini" && l.to === "server")!.label;
      const other = plan({ do: "add_to", target: { ref: "d" }, nodes: [], edges: [back] }, { do: "add_to", target: { id: "elsewhere" }, nodes: [], edges: [back] });
      expect(fitPlan(other, p, fresh, [bare, { id: "e", kind: "diagram", title: "Empty" }], fresh).steps.at(-1)).toEqual({ do: "add_to", target: { id: "s1" }, nodes: [], edges: [
        { from: "browser", to: "server", label: "words" }, { from: "server", to: "gemini", label: "asks" }, { from: "gemini", to: "server" }, back,
      ] });
    });
  });

  it("a misheard alias counts as saying the real name (so a node named that way is not dropped as unsaid)", () => {
    const p = sample();
    expect(heardWith("then the server asks jiminy what to draw", p)).toBe("then the server asks jiminy what to draw Gemini App server");
    expect(heardWith("Gemini and the board", p)).toBe("Gemini and the board"); // said by their real names already
    expect(heardWith("nothing known here", p)).toBe("nothing known here");
    const bare = sample();
    delete bare.system;
    bare.glossary = [];
    expect(heardWith("jiminy", bare)).toBe("jiminy");
    // The longest name wins: "the app server" is the App server, never also the Browser by its alias "the app"
    // (seen in the agent eval 2026-11-27: browser <-> server arrows nobody asked for).
    const app = sample();
    app.system!.parts.find((x) => x.id === "browser")!.aliases = ["the app"];
    expect(heardWith("then the app server asks jiminy", app)).toBe("then the app server asks jiminy Gemini");
    expect(heardWith("open the app on your laptop", app)).toBe("open the app on your laptop Browser");
    expect(heardWith("the app and then the app server", app)).toBe("the app and then the app server Browser");
    // Parts with no aliases are matched by their label only; an arrow to a node nobody knows keeps its id.
    const plain = sample();
    plain.system!.parts = plain.system!.parts.map(({ aliases: _a, ...x }) => x);
    expect(heardWith("the browser talks", plain)).toBe("the browser talks");
    const out = fitPlan(plan({ do: "add_to", target: { id: "s1" }, nodes: [{ id: "n", label: "browser" }], edges: [{ from: "n", to: "elsewhere" }] }), plain, "the browser");
    expect(out.steps[0]).toEqual({ do: "add_to", target: { id: "s1" }, nodes: [{ id: "browser", label: "Browser", icon: "browser", group: "In the room" }], edges: [{ from: "browser", to: "elsewhere" }] });
  });
});

describe("a part with its own sketch (made once in setup)", () => {
  const sketch = { title: "Smart pen", parts: [{ id: "body", label: "pen", draw: "rect 100 50 60 300 bold" }] };
  const withSketch = (s?: object) => {
    const p = structuredClone(SAMPLE);
    p.system!.parts.push({ id: "pen", label: "Smart pen", picture: "sketch", aliases: ["the pen"] });
    if (s) (p as DemoPack).sketches = { pen: s as never };
    return p;
  };
  it("checks: a sketch that draws passes; none, or one that draws nothing, is a problem", () => {
    expect(checkPack(withSketch(sketch)).ok).toBe(true);
    expect(checkPack(withSketch()).ok || (checkPack(withSketch()) as { problems: string[] }).problems).toEqual([`system.parts.pen: picture "sketch" needs a sketch in sketches.pen that draws`]);
    const bad = checkPack(withSketch({ title: "Smart pen", parts: [{ id: "x", label: "", draw: "nonsense" }] }));
    expect(bad.ok).toBe(false);
  });
  it("the brief tells the model to sketch it; fitPlan draws the prepared sketch, found by label or alias", () => {
    const p = withSketch(sketch);
    expect(briefOf(p)).toContain("pen: Smart pen [sketch: its own picture");
    const said = { kind: "sketch", title: "the pen", sketch: { w: 1, h: 1, parts: [] } } as never;
    const out = fitPlan({ heard: "", plan: "", sure: 0.9, steps: [{ do: "draw", item: said }, { do: "draw", item: { kind: "doodle", doodle: "heart", title: "Heart" } }] }, p, "the pen");
    expect(out.steps[0]).toMatchObject({ do: "draw", item: { kind: "sketch", title: "Smart pen" } });
    expect((out.steps[0] as { item: { sketch: { parts: unknown[] } } }).item.sketch.parts.length).toBe(1);
    expect(out.steps[1]).toMatchObject({ item: { kind: "doodle" } }); // not a sketch part
    // A sketch part whose sketch went missing is left as the model drew it.
    const gone = { ...p, sketches: {} };
    expect(fitPlan({ heard: "", plan: "", sure: 0.9, steps: [{ do: "draw", item: said }] }, gone, "the pen").steps[0]).toMatchObject({ item: { title: "the pen" } });
  });
});

it("a sketch part with no aliases is found by its label", () => {
  const p = structuredClone(SAMPLE);
  p.system!.parts.push({ id: "pen", label: "Smart pen", picture: "sketch" });
  (p as DemoPack).sketches = { pen: { title: "Smart pen", parts: [{ id: "b", label: "pen", draw: "rect 100 50 60 300" }] } };
  const out = fitPlan({ heard: "", plan: "", sure: 0.9, steps: [{ do: "draw", item: { kind: "sketch", title: "Smart pen", sketch: { w: 1, h: 1, parts: [] } } as never }] }, p, "smart pen");
  expect((out.steps[0] as { item: { sketch: { parts: unknown[] } } }).item.sketch.parts).toHaveLength(1);
});

describe("withWords: corrected words join the speech service's list", () => {
  it("adds the newest corrections first, once each, after the base list, within the budget", () => {
    expect(withWords(["Chalkify", "zoom in"], ["Puliyogare", "tamarind", "chalkify"])).toEqual(["Chalkify", "zoom in", "tamarind", "Puliyogare"]);
    expect(withWords(["a"], [])).toEqual(["a"]);
    const full = Array.from({ length: 200 }, (_, i) => `word${i}`);
    const out = withWords([], full);
    expect(out.reduce((n, t) => n + keytermTokens(t), 0)).toBeLessThanOrEqual(KEYTERM_BUDGET);
    expect(out[0]).toBe("word199"); // the newest kept when the list is full
    // A long word that doesn't fit is skipped; a later short one still gets in.
    const base = Array.from({ length: 87 }, () => "abc"); // 2 tokens each: 174 tokens... then fill near the cap
    const near = withWords([...base, ...Array.from({ length: 87 }, (_, i) => `x${i}`)], ["a-very-long-word-that-will-not-fit-in-what-is-left", "ok"]);
    expect(near.at(-1)).toBe("ok");
  });
});
