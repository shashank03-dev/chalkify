import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { KEYTERMS } from "@/board/asr";
import { briefOf, checkPack, contrast, fitPlan, heardWith, KEYTERM_BUDGET, keytermsOf, keytermTokens, openingCuesOf, PAPER, teamCuesOf, closingCuesOf, pictureExists, type DemoPack } from "@/demo/pack";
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
    p.topics[1]!.parts = ["ghost"];
    p.topics[1]!.flow = "nope";
    p.topics[2]!.facts = ["missing"];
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
