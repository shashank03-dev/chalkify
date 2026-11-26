// Picture diagrams: icon nodes instead of boxes, the cycle ring, and the drawing skill the live AI is given.
import { describe, expect, it } from "vitest";
import { parseDecision } from "@/board/decision";
import { systemPrompt } from "@/board/prompt";
import { drawingSkill } from "@/board/skill";
import { buildShape } from "@/board/tldrawPort";
import { ICON_IDS, ICONS, iconSvg } from "@/library/icons";
import { cycleOrder, exitPoint, layoutFreeform, PICTURE, renderFreeformSvg } from "@/library/miss";
import { HAND, handStrokes } from "@/canvas/handwriting/handwriting";

const WATER = {
  nodes: [{ id: "sea", label: "sea", icon: "sea" }, { id: "cloud", label: "clouds", icon: "cloud" }, { id: "rain", label: "rain", icon: "rain" }],
  edges: [{ from: "sea", to: "cloud", label: "evaporates" }, { from: "cloud", to: "rain" }, { from: "rain", to: "sea" }],
};
const overlaps = (a: { x: number; y: number; w: number; h: number }, b: typeof a) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

describe("icons", () => {
  it("every icon draws in the house style: ink strokes, no NaN, no stray colours, deterministic", () => {
    expect(ICONS.length).toBeGreaterThanOrEqual(50);
    for (const { id, means } of ICONS) {
      const svg = iconSvg(id)!;
      expect(svg, id).toContain("data-stroke");
      expect(svg, id).not.toMatch(/NaN|undefined/);
      expect(svg, id).not.toContain("#1C1D22"); // strokes are the shape's ink, so tone and export work
      expect(svg).toBe(iconSvg(id));
      expect(means.length, id).toBeGreaterThan(2);
      expect(ICON_IDS.has(id)).toBe(true);
    }
    expect(iconSvg("crown")).toContain("<circle"); // dots stay dots
  });
  it("unknown or inherited names are not icons", () => {
    expect(iconSvg("nope")).toBeNull();
    expect(iconSvg("toString")).toBeNull();
  });
});

describe("picture diagram layout", () => {
  it("a node with an icon is the picture plus a short label, and never a box", () => {
    const l = layoutFreeform({ nodes: [{ id: "k", label: "king", icon: "crown" }, { id: "w", label: "words only" }, { id: "x", label: "bad icon", icon: "spaceship" }], edges: [{ from: "k", to: "w" }, { from: "w", to: "x" }] });
    const [k, w, x] = l.nodes;
    expect(k).toMatchObject({ icon: "crown", h: PICTURE.icon + PICTURE.gap + PICTURE.label + 6 });
    expect(w!.icon).toBeUndefined();
    expect(x!.icon).toBeUndefined(); // unknown icon: the words alone, same as no icon
    expect(x!.h).toBe(w!.h);
    const svg = renderFreeformSvg(l);
    expect(svg).toContain(`scale(${PICTURE.icon / 100})`);
    expect(svg).toContain("king");
    expect(svg).toContain("words only");
    // Old boxes were rough rects (4 corners, closed); a picture diagram draws icons, arrows and words only.
    expect(svg).not.toMatch(/<rect/);
    expect(svg).toBe(renderFreeformSvg(l));
  });

  it("a long label widens the node so words never spill over the next one", () => {
    const l = layoutFreeform({ nodes: [{ id: "a", label: "British East India Company", icon: "ship" }, { id: "b", label: "Bengal", icon: "flag" }], edges: [] });
    expect(l.nodes[0]!.w).toBeGreaterThan(PICTURE.icon + 16);
    expect(l.nodes[1]!.w).toBe(PICTURE.icon + 16);
    expect(overlaps(l.nodes[0]!, l.nodes[1]!)).toBe(false);
  });

  it("a node is as wide as its lettering really is, wide capitals included (an estimate per letter let them spill)", () => {
    const l = layoutFreeform({ nodes: [{ id: "a", label: "API GATEWAY", icon: "server" }, { id: "b", label: "WWW MMM" }, { id: "c", label: "db" }], edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }] });
    const ink = (s: string, px: number) => handStrokes(s, { fontPx: px, seed: "x" }).width + 2 * HAND.padLeft * px;
    expect(l.nodes[0]!.w).toBeGreaterThanOrEqual(ink("API GATEWAY", PICTURE.label));
    expect(l.nodes[1]!.w).toBeGreaterThanOrEqual(ink("WWW MMM", 22));
    for (const [x, y] of [[0, 1], [1, 2], [0, 2]] as const) expect(overlaps(l.nodes[x]!, l.nodes[y]!)).toBe(false);
  });

  it("a simple cycle is drawn as a ring: first node on top, clockwise, curved arrows outside the nodes", () => {
    const l = layoutFreeform(WATER);
    const [sea, cloud, rain] = l.nodes;
    expect(sea!.y).toBeLessThan(cloud!.y); // sea at the top
    expect(cloud!.x).toBeGreaterThan(rain!.x); // clockwise: cloud to the right, rain to the left
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) expect(overlaps(l.nodes[i]!, l.nodes[j]!)).toBe(false);
    expect(l.edges).toHaveLength(3);
    for (const e of l.edges) {
      expect(e.points).toHaveLength(9);
      for (const p of [e.points[0]!, e.points[8]!]) for (const n of l.nodes) expect(p.x > n.x && p.x < n.x + n.w && p.y > n.y && p.y < n.y + n.h).toBe(false);
      for (const p of e.points) expect(p.x >= 0 && p.y >= 0 && p.x <= l.bbox.w && p.y <= l.bbox.h).toBe(true);
    }
    expect(l.edges[0]!.label).toBe("evaporates");
    expect(l.edges[1]!.label).toBeUndefined();
    for (const n of l.nodes) expect(n.x >= 0 && n.y >= 0 && n.x + n.w <= l.bbox.w && n.y + n.h <= l.bbox.h).toBe(true);
    expect(renderFreeformSvg(l)).toContain("evaporates");
  });

  it("cycleOrder only accepts one simple loop of 3 or more", () => {
    const n = (k: number) => Array.from({ length: k }, (_, i) => ({ id: `n${i}` }));
    const e = (...p: [number, number][]) => p.map(([a, b]) => ({ from: `n${a}`, to: `n${b}` }));
    expect(cycleOrder(n(3), e([0, 2], [2, 1], [1, 0]))).toEqual(["n0", "n2", "n1"]);
    expect(cycleOrder(n(2), e([0, 1], [1, 0]))).toBeNull(); // too small to be a ring
    expect(cycleOrder(n(3), e([0, 1], [1, 2]))).toBeNull(); // a chain
    expect(cycleOrder(n(3), e([0, 1], [0, 2], [2, 0]))).toBeNull(); // a node with two arrows out
    expect(cycleOrder(n(3), e([0, 1], [2, 1], [1, 0]))).toBeNull(); // a node with two arrows in
    expect(cycleOrder(n(6), e([0, 1], [1, 2], [2, 0], [3, 4], [4, 5], [5, 3]))).toBeNull(); // two loops
  });

  it("not a cycle: dagre, with duplicate, dangling and self edges dropped", () => {
    const l = layoutFreeform({ nodes: [{ id: "a", label: "A", icon: "sun" }, { id: "b", label: "B" }, { id: "a", label: "dup" }], edges: [{ from: "a", to: "b" }, { from: "a", to: "b" }, { from: "a", to: "z" }, { from: "b", to: "b" }] });
    expect(l.nodes.map((n) => n.label)).toEqual(["A", "B"]);
    expect(l.edges).toHaveLength(1);
    expect(l.nodes[0]!.y).toBeLessThan(l.nodes[1]!.y);
    const lr = layoutFreeform({ nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [{ from: "a", to: "b" }] }, "LR");
    expect(lr.nodes[0]!.x).toBeLessThan(lr.nodes[1]!.x);
  });

  it("exitPoint leaves the box on its edge, straight up, across, or from the centre itself", () => {
    const box = { cx: 0, cy: 0, w: 100, h: 40 };
    expect(exitPoint(box, { x: 0, y: -200 }, 0)).toEqual({ x: 0, y: -20 });
    expect(exitPoint(box, { x: 300, y: 0 }, 0)).toEqual({ x: 50, y: 0 });
    expect(exitPoint(box, { x: 300, y: 300 }, 0)).toEqual({ x: 20, y: 20 });
    expect(exitPoint(box, { x: 0, y: 0 })).toEqual({ x: 0, y: 0 }); // no direction: stays at the centre, never NaN
  });
});

describe("icons through the decision and the board", () => {
  const draw = (nodes: unknown[]) => parseDecision(JSON.stringify({ action: "draw", confidence: 0.9, items: [{ kind: "diagram", title: "Plassey", nodes, edges: [{ from: "a", to: "b" }] }] }));
  it("keeps known icons (any case), drops unknown or non-string ones and keeps the node", () => {
    const d = draw([{ id: "a", label: "Clive", icon: " Swords " }, { id: "b", label: "Nawab", icon: "dragon" }, { id: "c", label: "Bengal", icon: 7 }]);
    expect(d.items[0]).toMatchObject({ kind: "diagram", nodes: [{ id: "a", label: "Clive", icon: "swords" }, { id: "b", label: "Nawab" }, { id: "c", label: "Bengal" }] });
    const nodes = (d.items[0] as { nodes: object[] }).nodes;
    expect(nodes[1]).not.toHaveProperty("icon");
    expect(nodes[2]).not.toHaveProperty("icon");
  });

  it("buildShape draws the icons, and its part boxes match the drawn layout (so highlights land on the picture)", () => {
    const item = { kind: "diagram" as const, title: "Water cycle", nodes: WATER.nodes.map((n) => ({ ...n, color: "blue" as const })), edges: WATER.edges };
    const b = buildShape(item, "s1")!;
    const l = layoutFreeform(WATER);
    expect((b.props as { svg: string }).svg).toContain(`scale(${PICTURE.icon / 100})`);
    expect(b.w).toBe(l.bbox.w);
    expect(b.parts).toEqual(l.nodes.map((n) => ({ id: n.id, label: n.label, bbox: { x: n.x, y: n.y, w: n.w, h: n.h } })));
  });
});

describe("architecture diagrams: zones, arrow labels and pen order", () => {
  const room = "In the room", cloud = "Cloud services";
  const SYSTEM = {
    nodes: [
      { id: "browser", label: "Browser", icon: "browser", group: room }, { id: "deepgram", label: "Deepgram", icon: "mic", group: cloud },
      { id: "server", label: "App server", icon: "server", group: "Our server" }, { id: "gemini", label: "Gemini", icon: "chip", group: cloud },
      { id: "note", label: "Not in the pack" },
    ],
    edges: [
      { from: "browser", to: "deepgram", label: "audio" }, { from: "deepgram", to: "browser", label: "text" },
      { from: "browser", to: "server", label: "words" }, { from: "server", to: "gemini", label: "asks" }, { from: "gemini", to: "note" },
    ],
  };
  const inside = (a: { x: number; y: number; w: number; h: number }, b: typeof a) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
  const labelBox = (e: { label?: string; at?: { x: number; y: number } }) => {
    const w = handStrokes(e.label!, { fontPx: PICTURE.edgeLabel, seed: "x" }).width;
    return { x: e.at!.x - w / 2, y: e.at!.y - PICTURE.edgeLabel / 2, w, h: PICTURE.edgeLabel };
  };

  it("nodes with a group sit in one zone per group, with room for its name; zones never overlap; the frame fits", () => {
    const l = layoutFreeform(SYSTEM);
    expect(l.zones.map((z) => z.label)).toEqual([room, cloud, "Our server"]); // in the order the groups first appear
    for (const z of l.zones) {
      const mine = l.nodes.filter((n) => n.group === z.label);
      for (const n of mine) {
        expect(inside(n, z), `${n.id} in ${z.label}`).toBe(true);
        expect(n.y - z.y).toBeGreaterThanOrEqual(PICTURE.zoneTop); // the name is written above the nodes
      }
      for (const n of l.nodes.filter((m) => m.group !== z.label)) expect(overlaps(n, z), `${n.id} outside ${z.label}`).toBe(false);
      expect(inside(z, { x: 0, y: 0, w: l.bbox.w, h: l.bbox.h })).toBe(true);
    }
    for (let i = 0; i < l.zones.length; i++) for (let j = i + 1; j < l.zones.length; j++) expect(overlaps(l.zones[i]!, l.zones[j]!)).toBe(false);
    // Tight: the leftmost and topmost things drawn are one margin from the edge.
    expect(Math.min(...[...l.nodes, ...l.zones].map((r) => r.x))).toBe(PICTURE.pad);
    expect(Math.min(...[...l.nodes, ...l.zones, ...l.edges.flatMap((e) => (e.at ? [labelBox(e)] : []))].map((r) => r.y))).toBeCloseTo(PICTURE.pad, 0);
    const ys = (r: { y: number; h: number }) => r.y + r.h;
    expect(l.bbox.h - Math.max(...[...l.nodes, ...l.zones].map(ys))).toBeLessThanOrEqual(PICTURE.pad + 1);
  });

  it("reads left to right with groups (an architecture), top to bottom without; a loop with groups is not a ring", () => {
    const l = layoutFreeform(SYSTEM);
    const at = (id: string) => l.nodes.find((n) => n.id === id)!;
    expect(at("browser").x).toBeLessThan(at("server").x);
    expect(at("server").x).toBeLessThan(at("gemini").x);
    expect(layoutFreeform(SYSTEM, "TB").nodes.find((n) => n.id === "browser")!.y).toBeLessThan(layoutFreeform(SYSTEM, "TB").nodes.find((n) => n.id === "server")!.y);
    const loop = { nodes: WATER.nodes.map((n) => ({ ...n, group: "Sky" })), edges: WATER.edges };
    expect(layoutFreeform(loop).zones).toHaveLength(1); // the ring layout has no zones: this one went through dagre
    expect(layoutFreeform(WATER).zones).toEqual([]);
  });

  it("an arrow's label sits beside its line, clear of every picture; a two-way link is two arrows with their own labels", () => {
    const l = layoutFreeform(SYSTEM);
    const labelled = l.edges.filter((e) => e.label);
    expect(labelled.map((e) => e.label)).toEqual(["audio", "text", "words", "asks"]);
    expect(l.edges.find((e) => e.to === "note")).not.toHaveProperty("at");
    for (const e of labelled) {
      for (const n of l.nodes) expect(overlaps(labelBox(e), n), `${e.label} over ${n.id}`).toBe(false);
      const near = Math.min(...e.points.map((p) => Math.hypot(p.x - e.at!.x, p.y - e.at!.y)));
      expect(near, `${e.label} beside its line`).toBeGreaterThan(PICTURE.edgeLabel / 2); // not on the line
      expect(near).toBeLessThan(60); // but next to it
    }
    const [audio, text] = labelled;
    expect(Math.hypot(audio!.at!.x - text!.at!.x, audio!.at!.y - text!.at!.y)).toBeGreaterThan(PICTURE.edgeLabel);
    expect(audio!.points).not.toEqual(text!.points);
    // A ring's label goes outside the bow.
    const ring = layoutFreeform(WATER).edges[0]!;
    expect(ring.at).toBeDefined();
  });

  it("draws on like a person: each zone, then a node, then the arrows into what is already drawn; zones are dashed", () => {
    const svg = renderFreeformSvg(layoutFreeform(SYSTEM));
    const body = svg.slice(0, svg.indexOf('data-boil-variant="1"'));
    const order = [...body.matchAll(/data-part="([^"]+)"/g)].map((m) => m[1]);
    expect(order).toEqual([
      `zone:${room}`, "browser", `zone:${cloud}`, "deepgram", "edge:browser:deepgram", "edge:deepgram:browser",
      "zone:Our server", "server", "edge:browser:server", "gemini", "edge:server:gemini", "note", "edge:gemini:note",
    ]);
    const zone = body.slice(body.indexOf(`data-part="zone:${room}"`), body.indexOf('data-part="browser"'));
    expect((zone.match(/data-stroke/g) ?? []).length).toBe(1); // the dashed loop is one stroke for the draw-on...
    expect((zone.match(/<path /g) ?? []).length).toBeGreaterThan(20); // ...made of many short dashes
    expect(zone).toContain(`data-label="${room}"`);
    expect(svg).not.toMatch(/NaN|undefined/);
    expect(svg).toBe(renderFreeformSvg(layoutFreeform(SYSTEM)));
  });

  it("buildShape passes each node's group through, so a Demo Pack diagram is drawn in its zones", () => {
    const b = buildShape({ kind: "diagram", title: "How it works", nodes: SYSTEM.nodes.slice(0, 2), edges: SYSTEM.edges.slice(0, 2) }, "s1")!;
    expect((b.props as { svg: string }).svg).toContain(`data-part="zone:${room}"`);
    expect(b.parts!.map((p) => p.id)).toEqual(["browser", "deepgram"]); // zones are not parts to point at
  });
});

describe("drawing skill", () => {
  it("is part of the cached system prompt and lists every icon with its meaning", () => {
    const s = systemPrompt();
    expect(s).toContain(drawingSkill());
    expect(drawingSkill()).toBe(drawingSkill());
    for (const i of ICONS) expect(drawingSkill()).toContain(`${i.id} (${i.means})`);
    expect(s).toContain("any subject");
    expect(s).toContain('"icon":"<icon id>"');
  });
  it("states the rules: pictures first, guess the topic picture, no repeats, stay in role", () => {
    const k = drawingSkill();
    expect(k).toContain("PICTURES FIRST, WORDS LAST");
    expect(k).toMatch(/topic announced/i);
    expect(k).toContain("No dates or numbers the teacher did not say");
    expect(k).toContain("Draw only what is new");
    expect(k).toContain("STAY IN YOUR ROLE");
  });
  it("its worked examples are valid decisions that draw icon diagrams", () => {
    const examples = drawingSkill().split("\n").filter((l) => l.startsWith("{"));
    expect(examples).toHaveLength(2);
    for (const ex of examples) {
      const d = parseDecision(ex);
      expect(d.action).toBe("draw");
      const diagram = d.items.find((i) => i.kind === "diagram") as { nodes: { icon?: string }[] };
      expect(diagram.nodes.every((n) => n.icon && ICON_IDS.has(n.icon))).toBe(true);
    }
  });
});
