import { describe, expect, it } from "vitest";
import { byAddressee, FIXES, fixSteps, grounded, isDestructive, namesBoard, NOTES, NOTHING, parsePlan, PLAN, respell, type Step, type ToolCall } from "@/board/plan";
import type { BoardItem } from "@/board/types";
import { SESSION } from "@/board/session";

const BOARD: BoardItem[] = [
  { id: "shape:a", kind: "diagram", title: "App flow", parts: [{ id: "u", label: "user" }, { id: "s", label: "server" }] },
  { id: "shape:b", kind: "shape", title: "circle" },
];
const call = (name: string, args: unknown): ToolCall => ({ name, args });
const steps = (calls: ToolCall[], said?: { text: string; unfinished?: boolean }) => parsePlan(calls, BOARD, said).steps;

describe("parsePlan: analyze and nothing", () => {
  it("analyze sets what was heard, the plan and a clamped sureness; nothing adds no step", () => {
    expect(parsePlan([call("analyze", { heard: "h", plan: "p", sure: 3 }), call("nothing", { why: "filler" })], BOARD)).toEqual({ heard: "h", plan: "p", sure: 1, steps: [] });
    expect(parsePlan([call("analyze", { heard: 1, plan: null, sure: "x" })], BOARD)).toEqual({ heard: "", plan: "", sure: 0, steps: [] });
    expect(parsePlan([call("analyze", { sure: -2 })], BOARD).sure).toBe(0);
    expect(parsePlan([call("analyze", null)], BOARD).sure).toBe(PLAN.unanalyzed); // unreadable analyze: the default stands
    expect(parsePlan([], BOARD)).toEqual({ heard: "", plan: "", sure: PLAN.unanalyzed, steps: [] });
    expect(NOTHING.steps).toEqual([]);
  });

  it("ignores unknown tools and caps the steps", () => {
    expect(steps([call("explode", {})])).toEqual([]);
    const many = Array.from({ length: PLAN.maxSteps + 3 }, () => call("camera", { op: "zoom_in" }));
    expect(steps(many)).toHaveLength(PLAN.maxSteps);
  });
});

describe("parsePlan: drawing", () => {
  it("shapes, with a label only when given, a meaning colour (ink means none) and a placement", () => {
    expect(steps([call("draw_shape", { shape: "circle", ref: "c1" }), call("draw_shape", { shape: "square", label: " in ", color: "ink", at: { relation: "inside", of: "c1" } })])).toEqual([
      { do: "draw", ref: "c1", item: { kind: "shape", shape: "circle", title: "circle" } },
      { do: "draw", item: { kind: "shape", shape: "square", title: "in", label: "in" }, at: { relation: "inside", of: { ref: "c1" } } },
    ]);
    expect(steps([call("draw_shape", { shape: "star", color: "red", label: "" })])).toEqual([{ do: "draw", item: { kind: "shape", shape: "star", title: "star", color: "red" } }]);
    expect(steps([call("draw_shape", { shape: "blob" })])).toEqual([]);
  });

  it("refs: a name that looks like a board ref or is taken is dropped, the drawing is kept", () => {
    expect(steps([call("draw_shape", { shape: "circle", ref: "s1" }), call("draw_shape", { shape: "circle", ref: "n1" }), call("draw_shape", { shape: "circle", ref: "n1" }), call("draw_shape", { shape: "circle", ref: "bad ref!" })]).map((s) => ("ref" in s ? s.ref : undefined))).toEqual([undefined, "n1", undefined, undefined]);
  });

  it("inside or around nothing drops the step, beside nothing drops only the placement; board refs and parts resolve", () => {
    expect(steps([call("draw_shape", { shape: "circle", at: { relation: "inside", of: "s9" } })])).toEqual([]);
    expect(steps([call("draw_shape", { shape: "circle", at: { relation: "around", of: "n1" } })])).toEqual([]);
    expect(steps([call("write", { style: "heading", text: "The water cycle" }), call("draw_picture", { picture: "water-cycle", at: { relation: "below", of: "n1" } })])[1]).toEqual({ do: "draw", item: { kind: "doodle", doodle: "water-cycle", title: "Water cycle" } });
    expect(steps([call("draw_shape", { shape: "circle", at: { relation: "around", of: "s1.s" } })])[0]).toMatchObject({ at: { relation: "around", of: { id: "shape:a", part: "s" } } });
    expect(steps([call("draw_shape", { shape: "circle", at: { relation: "around", of: "s1.nope" } })])[0]).toMatchObject({ at: { of: { id: "shape:a" } } }); // unknown part: the whole drawing
    expect(steps([call("draw_shape", { shape: "circle", at: { relation: "sideways", of: "s1" } })])[0]).not.toHaveProperty("at"); // unreadable placement: ignored
    expect(steps([call("draw_shape", { shape: "circle", ref: "c" }), call("draw_shape", { shape: "dot", at: { relation: "inside", of: "c.part" } }), call("animate", { target: "c.rim", motion: "pulse" })])[1]).toEqual({ do: "animate", target: { ref: "c", part: "rim" }, motion: "pulse" });
  });

  it("pictures: a doodle when one exists, else that one icon, else nothing", () => {
    expect(steps([call("draw_picture", { picture: "Plant Cell" })])).toEqual([{ do: "draw", item: { kind: "doodle", doodle: "plant-cell", title: "Plant cell" } }]);
    expect(steps([call("draw_picture", { picture: "heart", title: "The heart" })])[0]).toMatchObject({ item: { kind: "doodle", doodle: "heart", title: "The heart" } });
    expect(steps([call("draw_picture", { picture: "book", label: "notes" })])).toEqual([{ do: "draw", item: { kind: "diagram", title: "notes", nodes: [{ id: "a", label: "notes", icon: "book" }], edges: [] } }]);
    expect(steps([call("draw_picture", { picture: "book" })])[0]).toMatchObject({ item: { title: "book", nodes: [{ label: "book" }] } });
    expect(steps([call("draw_picture", { picture: "spaceship" })])).toEqual([]);
  });

  it("diagrams: duplicate ids dropped, arrows only between real different nodes, wrong icons dropped", () => {
    const [d] = steps([call("draw_diagram", { title: "Flow", color: "blue", nodes: [{ id: "a", label: "app", icon: "computer" }, { id: "a", label: "again" }, { id: "b", label: "server", icon: "Unicorn", color: "red" }], edges: [{ from: "a", to: "b", label: "sends" }, { from: "a", to: "a" }, { from: "a", to: "z" }, { from: "b", to: "a", label: "" }] })]);
    expect(d).toEqual({ do: "draw", item: { kind: "diagram", title: "Flow", color: "blue", nodes: [{ id: "a", label: "app", icon: "computer" }, { id: "b", label: "server", color: "red" }], edges: [{ from: "a", to: "b", label: "sends" }, { from: "b", to: "a" }] } });
    expect(steps([call("draw_diagram", { title: "x", nodes: [] })])).toEqual([]);
    expect(steps([call("draw_diagram", { title: "x", nodes: [{ id: "a", label: "a" }], edges: "bad" })])[0]).toMatchObject({ item: { edges: [] } });
  });

  it("half a sentence: diagram nodes nobody said are dropped (and a diagram of only those is nothing)", () => {
    const said = { text: "and then the server", unfinished: true };
    expect(steps([call("draw_diagram", { title: "x", nodes: [{ id: "s", label: "Server" }, { id: "d", label: "Database" }] })], said)[0]).toMatchObject({ item: { nodes: [{ id: "s", label: "Server" }] } });
    expect(steps([call("draw_diagram", { title: "x", nodes: [{ id: "d", label: "Database" }] })], said)).toEqual([]);
    expect(steps([call("draw_diagram", { title: "x", nodes: [{ id: "d", label: "Database" }] })], { text: "and then the server" })).toHaveLength(1); // a finished sentence may name things in its own words
  });

  it("a topic announced (a heading in the answer): its diagram keeps only what was said, so the parts come as they are taught", () => {
    const said = { text: "Um, so today we're gonna learn, like, how photosynthesis works." };
    const diagram = call("draw_diagram", { title: "How plants make food", nodes: [{ id: "p", label: "photosynthesis" }, { id: "w", label: "water" }, { id: "s", label: "sunlight" }], edges: [{ from: "w", to: "p" }] });
    // Heading after the diagram, or before it: either way the diagram is cut to what was said.
    for (const calls of [[diagram, call("write", { style: "heading", text: "Photosynthesis" })], [call("write", { style: "heading", text: "Photosynthesis" }), diagram]]) {
      const out = steps(calls, said);
      expect(out.map((s) => (s as { item: { kind: string } }).item.kind).sort()).toEqual(["diagram", "note"]);
      expect(out.find((s) => (s as { item: { kind: string } }).item.kind === "diagram")).toMatchObject({ item: { nodes: [{ id: "p", label: "photosynthesis" }], edges: [] } });
    }
    // Nothing of it said: the heading alone. A picture of the topic itself still comes with it.
    const unsaid = call("draw_diagram", { title: "x", nodes: [{ id: "w", label: "water" }] });
    expect(steps([call("write", { style: "heading", text: "Photosynthesis" }), unsaid], said)).toHaveLength(1);
    expect(steps([call("write", { style: "heading", text: "Photosynthesis" }), call("draw_picture", { picture: "leaf", label: "photosynthesis" })], said)).toHaveLength(2);
    // Asked of the board itself ("Chalkify, show the whole process"): its own answer, by request.
    expect(steps([call("analyze", { to: "board", heard: "x", plan: "x", sure: 0.9 }), call("write", { style: "heading", text: "Photosynthesis" }), unsaid], said)).toHaveLength(2);
    // A heading with nothing announced in a later line doesn't change an ordinary full-sentence diagram.
    expect(steps([unsaid], said)).toHaveLength(1);
  });

  it("write: headings, short notes and formulas with only their own symbols", () => {
    expect(steps([call("write", { style: "heading", text: "Forces", color: "green" })])).toEqual([{ do: "draw", item: { kind: "note", style: "heading", text: "Forces", color: "green" } }]);
    expect(steps([call("write", { style: "note", text: "x".repeat(200) })])[0]).toMatchObject({ item: { kind: "note", style: "text", text: "x".repeat(140) } });
    expect(steps([call("write", { style: "formula", text: "F = m a", title: "Newton", color: "red", variables: [{ symbol: "F", meaning: "force" }, { symbol: "q", meaning: "charge" }] })])).toEqual([{ do: "draw", item: { kind: "formula", tex: "F = m a", variables: [{ symbol: "F", meaning: "force" }], title: "Newton", color: "red" } }]);
    expect(steps([call("write", { style: "formula", text: "v = d/t", variables: "bad" })])[0]).toMatchObject({ item: { kind: "formula", variables: [], title: "v = d/t" } });
    expect(steps([call("write", { style: "poem", text: "x" })])).toEqual([]);
  });

  it("components: params from JSON, defaults when the JSON is broken or the params are wrong, nothing when unknown", () => {
    expect(steps([call("draw_component", { component: "cmp_binary_tree", params_json: '{"values":[1,2,3]}', title: "Tree" })])[0]).toMatchObject({ item: { kind: "component", component: "cmp_binary_tree", params: { values: [1, 2, 3] }, title: "Tree" } });
    expect(steps([call("draw_component", { component: "cmp_binary_tree", params_json: "{oops" })])[0]).toMatchObject({ item: { component: "cmp_binary_tree", title: "cmp_binary_tree" } });
    expect(steps([call("draw_component", { component: "cmp_binary_tree", params_json: '{"values":"no"}' })])[0]).toMatchObject({ item: { params: { values: [8, 4, 12, 2, 6, 10, 14] } } });
    expect(steps([call("draw_component", { component: "cmp_binary_tree" })])).toHaveLength(1);
    expect(steps([call("draw_component", { component: "cmp_nope" })])).toEqual([]);
  });
});

describe("parsePlan: editing the board", () => {
  it("add_to keeps only said nodes, strips board refs from arrow ends, drops arrows to dropped nodes", () => {
    const said = { text: "and the server checks the user in the database" };
    expect(steps([call("add_to", { target: "s1", nodes: [{ id: "d", label: "Database" }, { id: "x", label: "Cache" }], edges: [{ from: "s1.s", to: "d" }, { from: "s", to: "x" }, { from: "d", to: "d" }] })], said)).toEqual([
      { do: "add_to", target: { id: "shape:a" }, nodes: [{ id: "d", label: "Database" }], edges: [{ from: "s", to: "d" }] },
    ]);
    expect(steps([call("add_to", { target: "s1", edges: [{ from: "u", to: "s", label: "asks" }] })], said)).toEqual([{ do: "add_to", target: { id: "shape:a" }, nodes: [], edges: [{ from: "u", to: "s", label: "asks" }] }]);
    expect(steps([call("add_to", { target: "s1", nodes: [{ id: "x", label: "Cache" }] })], said)).toEqual([]); // nothing said is left
    expect(steps([call("add_to", { target: "s9", nodes: [{ id: "d", label: "database" }] })], said)).toEqual([]);
    expect(steps([call("add_to", { target: "s1", nodes: "bad", edges: "bad" })], said)).toEqual([]);
    expect(steps([call("add_to", { nodes: [] })])).toEqual([]);
    expect(steps([call("add_to", { target: "s1", nodes: [{ id: "d", label: "Database" }] })])).toHaveLength(1); // no transcript given: not checked
  });

  it("connect needs two different, real ends", () => {
    expect(steps([call("connect", { from: "s1", to: "s2", label: "uses" })])).toEqual([{ do: "connect", from: { id: "shape:a" }, to: { id: "shape:b" }, label: "uses" }]);
    expect(steps([call("connect", { from: "s1", to: "s2" })])).toEqual([{ do: "connect", from: { id: "shape:a" }, to: { id: "shape:b" } }]);
    expect(steps([call("connect", { from: "s1", to: "s1" })])).toEqual([]);
    expect(steps([call("connect", { from: "s1", to: "s7" })])).toEqual([]);
    expect(steps([call("connect", { from: "s1" })])).toEqual([]);
  });

  it("change: move, size, colour, words; something must change and the target and placement must exist", () => {
    expect(steps([call("change", { target: "s2", move: { relation: "inside", of: "s1" }, size: "bigger", color: "teal", label: "Sun" })])).toEqual([
      { do: "change", target: { id: "shape:b" }, at: { relation: "inside", of: { id: "shape:a" } }, size: "bigger", color: "teal", label: "Sun" },
    ]);
    expect(steps([call("change", { target: "s1.u", label: "customer" })])).toEqual([{ do: "change", target: { id: "shape:a", part: "u" }, label: "customer" }]);
    expect(steps([call("change", { target: "s2", size: "huge" })])).toEqual([]);
    expect(steps([call("change", { target: "s2" })])).toEqual([]);
    expect(steps([call("change", { target: "s2", move: { relation: "inside", of: "s5" } })])).toEqual([]);
    expect(steps([call("change", { target: "s9", size: "smaller" })])).toEqual([]);
    expect(steps([call("change", {})])).toEqual([]);
  });

  it("animate, camera and erase", () => {
    expect(steps([call("animate", { target: "s1", motion: "flow" }), call("animate", { target: "s1", motion: "dance" }), call("animate", { target: "s8", motion: "spin" })])).toEqual([{ do: "animate", target: { id: "shape:a" }, motion: "flow" }]);
    expect(steps([call("camera", { op: "zoom_to", target: "s1.u" }), call("camera", { op: "zoom_to" }), call("camera", { op: "zoom_fit", target: "s1" }), call("camera", { op: "fly" })])).toEqual([
      { do: "camera", op: "zoom_to", target: { id: "shape:a", part: "u" } }, { do: "camera", op: "zoom_fit" },
    ]);
    expect(steps([call("erase", { what: "it", target: "s2" }), call("erase", { what: "it" }), call("erase", { what: "all" }), call("erase", { what: "last" }), call("erase", { what: "some" })])).toEqual([
      { do: "erase", what: "it", target: { id: "shape:b" } }, { do: "erase", what: "all" }, { do: "erase", what: "last" },
    ]);
  });

  it("only erasing one drawing or the whole board counts as destructive", () => {
    expect([{ do: "erase", what: "it" }, { do: "erase", what: "all" }, { do: "erase", what: "last" }, { do: "camera", op: "zoom_in" }].map((s) => isDestructive(s as never))).toEqual([true, true, false, false]);
  });
});

describe("grounded", () => {
  it("a label counts as said when one of its words (3+ letters) shares its first 4 letters with a said word", () => {
    expect(grounded("Database", "checks the user in the database")).toBe(true);
    expect(grounded("Checks", "the server checked it")).toBe(true);
    expect(grounded("Servers", "our server")).toBe(true);
    expect(grounded("Database", "and then the server")).toBe(false);
    expect(grounded("the and", "the and the")).toBe(false); // only filler words: never "said"
    expect(grounded("", "anything")).toBe(false);
  });
});

describe("parsePlan: malformed calls", () => {
  it("a picture or component call without its id is dropped; a change with no move keeps only what it asks", () => {
    expect(steps([call("draw_picture", { label: "x" }), call("draw_component", { title: "x" })])).toEqual([]);
    expect(steps([call("change", { target: "s2", color: "red" })])).toEqual([{ do: "change", target: { id: "shape:b" }, color: "red" }]);
  });
});

describe("parsePlan: add_to arrow ends", () => {
  const said = { text: "and the server sends the answer back to the phone" };
  const edgesOf = (args: unknown) => {
    const s = steps([call("add_to", args)], said)[0];
    return s?.do === "add_to" ? s.edges : null;
  };
  it("garbled ids the model really sent are read as the node they start with (measured 2026-11-25)", () => {
    for (const from of ["s/s", 's",label:', "sেই", "s1.s", "S", "server", " Server "]) {
      expect(edgesOf({ target: "s1", nodes: [{ id: "ph", label: "phone" }], edges: [{ from, to: "ph" }] })).toEqual([{ from: "s", to: "ph" }]);
    }
  });
  it("labels and ids of new nodes resolve too; ends nobody knows are left for the board to drop", () => {
    expect(edgesOf({ target: "s1", nodes: [{ id: "ph", label: "phone" }], edges: [{ from: "server", to: "Phone" }] })).toEqual([{ from: "s", to: "ph" }]);
    expect(edgesOf({ target: "s1", edges: [{ from: "s", to: "queue" }] })).toEqual([{ from: "s", to: "queue" }]);
    expect(edgesOf({ target: "s1", edges: [{ from: "s", to: "/s" }] })).toEqual([{ from: "s", to: "/s" }]);
    // Not a diagram (a circle): it can't grow, so the new nodes are a new diagram; an end nobody said is left out.
    expect(steps([call("add_to", { target: "s2", nodes: [{ id: "ph", label: "phone" }], edges: [{ from: "ph!", to: "x" }] })], said)[0]).toEqual(
      { do: "draw", item: { kind: "diagram", title: "phone", nodes: [{ id: "ph", label: "phone" }], edges: [] } });
  });
  it("a diagram drawn earlier in the same plan: its own nodes are the known ends", () => {
    const p = parsePlan([
      call("draw_diagram", { ref: "f", title: "Flow", nodes: [{ id: "app", label: "app" }] }),
      call("add_to", { target: "f", nodes: [{ id: "srv", label: "server" }], edges: [{ from: "app!", to: "server" }] }),
    ], BOARD, { text: "the app talks to the server" }).steps;
    expect(p[1]).toMatchObject({ do: "add_to", edges: [{ from: "app", to: "srv" }] });
    // A ref that is not a diagram can't grow either: a new diagram of what was said.
    const q = parsePlan([
      call("draw_shape", { ref: "c", shape: "circle" }),
      call("add_to", { target: "c", nodes: [{ id: "srv", label: "server" }], edges: [{ from: "x", to: "srv" }] }),
    ], BOARD, { text: "the server" }).steps;
    expect(q[1]).toEqual({ do: "draw", item: { kind: "diagram", title: "server", nodes: [{ id: "srv", label: "server" }], edges: [] } });
  });
  it("adding to a drawing that is not a diagram (seen live: a doodle) draws a new diagram, with each arrow end that was said", () => {
    const board: BoardItem[] = [{ id: "shape:d", kind: "doodle", title: "Say it, see it" }];
    const said = { text: "When I speak, the browser streams my voice to Deepgram." };
    const add = (args: object) => parsePlan([call("add_to", { target: "s1", ...args })], board, said).steps;
    expect(add({ nodes: [{ id: "deepgram", label: "Deepgram", icon: "mic" }], edges: [{ from: "browser", to: "deepgram", label: "audio" }, { from: "deepgram", to: "my_voice" }] })).toEqual([
      { do: "draw", item: { kind: "diagram", title: "Deepgram, browser, my voice", nodes: [{ id: "deepgram", label: "Deepgram", icon: "mic" }, { id: "browser", label: "browser" }, { id: "my_voice", label: "my voice" }], edges: [{ from: "browser", to: "deepgram", label: "audio" }, { from: "deepgram", to: "my_voice" }] } },
    ]);
    // Only arrows, and their ends never said: nothing to draw.
    expect(add({ edges: [{ from: "cache", to: "queue" }] })).toEqual([]);
  });
});

describe("parsePlan: never more than was asked", () => {
  it("an answer that skipped analyze may draw, but is never sure enough to erase", () => {
    const p = parsePlan([call("erase", { what: "all" }), call("draw_shape", { shape: "circle" })], BOARD);
    expect(p.steps).toHaveLength(2);
    expect(p.sure).toBeGreaterThanOrEqual(SESSION.minSure);
    expect(p.sure).toBeLessThan(SESSION.commitAt);
  });

  it("a part that is not on the board drops an erase or a change instead of hitting the whole drawing; pointing at it still points at the drawing", () => {
    expect(steps([call("erase", { what: "it", target: "s1.database" })])).toEqual([]);
    expect(steps([call("change", { target: "s1.database", color: "red" })])).toEqual([]);
    expect(steps([call("change", { target: "s1.s", color: "red" })])).toEqual([{ do: "change", target: { id: "shape:a", part: "s" }, color: "red" }]);
    expect(steps([call("animate", { target: "s1.database", motion: "point" })])).toEqual([{ do: "animate", target: { id: "shape:a" }, motion: "point" }]);
    expect(steps([call("erase", { what: "it", target: "s2" })])).toEqual([{ do: "erase", what: "it", target: { id: "shape:b" } }]);
  });
});

describe("parsePlan: the right drawing under the wrong tool", () => {
  it("a doodle or icon asked for as a library component is still drawn as that picture; a library id as a picture is drawn as the component", () => {
    expect(steps([call("draw_component", { component: "plant-cell", title: "Plant cell" })])).toEqual([{ do: "draw", item: { kind: "doodle", doodle: "plant-cell", title: "Plant cell" } }]);
    expect(steps([call("draw_component", { component: "crown" })])).toEqual([{ do: "draw", item: { kind: "diagram", title: "crown", nodes: [{ id: "a", label: "crown", icon: "crown" }], edges: [] } }]);
    const c = steps([call("draw_picture", { picture: "cmp_binary_tree", title: "Tree" })]);
    expect(c).toEqual([{ do: "draw", item: expect.objectContaining({ kind: "component", component: "cmp_binary_tree", title: "Tree" }) }]);
    expect(steps([call("draw_component", { component: "nope" }), call("draw_picture", { picture: "nope" })])).toEqual([]);
  });
});

describe("parsePlan: a new drawing named by the board number it will get", () => {
  it("s3 on a 2-item board is the first drawing of this answer (seen live: a picture placed below the heading it just wrote)", () => {
    const out = steps([call("write", { style: "heading", text: "The water cycle" }), call("draw_picture", { picture: "water-cycle", at: { relation: "below", of: "s3" } })]);
    expect(out).toEqual([
      { do: "draw", ref: "@1", item: { kind: "note", style: "heading", text: "The water cycle" } },
      { do: "draw", item: { kind: "doodle", doodle: "water-cycle", title: expect.any(String) }, at: { relation: "below", of: { ref: "@1" } } },
    ]);
    // A drawing that already has its own name keeps it; a number past this answer's drawings is still nothing.
    expect(steps([call("draw_shape", { shape: "circle", ref: "c" }), call("draw_shape", { shape: "square", at: { relation: "inside", of: "s3" } })])[1]).toEqual({ do: "draw", item: { kind: "shape", shape: "square", title: "square" }, at: { relation: "inside", of: { ref: "c" } } });
    expect(steps([call("draw_shape", { shape: "circle" }), call("draw_shape", { shape: "square", at: { relation: "inside", of: "s4" } })])).toHaveLength(1);
    expect(steps([call("animate", { target: "s3.a", motion: "point" })])).toEqual([]);
  });
});

describe("who it was said to", () => {
  const draw = { name: "draw_shape", args: { shape: "circle" } };
  const erase = { name: "erase", args: { what: "all" } };
  const zoom = { name: "camera", args: { op: "zoom_in" } };
  const an = (to?: string) => ({ name: "analyze", args: { heard: "x", plan: "y", sure: 0.9, ...(to ? { to } : {}) } });
  it("analyze's `to` is kept when valid and dropped when not", () => {
    expect(parsePlan([an("people")], []).to).toBe("people");
    expect(parsePlan([an("the class")], []).to).toBeUndefined();
    expect(parsePlan([an()], []).to).toBeUndefined();
  });
  it("talk to people draws nothing; teaching keeps drawings but drops the camera and erasing; an order keeps all", () => {
    expect(byAddressee(parsePlan([an("people"), draw], []), false).steps).toEqual([]);
    expect(byAddressee(parsePlan([an("teaching"), draw, erase, zoom, { name: "erase", args: { what: "last" } }], []), false).steps.map((s) => s.do)).toEqual(["draw", "erase"]);
    expect(byAddressee(parsePlan([an("board"), draw, erase, zoom], []), false).steps).toHaveLength(3);
    expect(byAddressee(parsePlan([an(), draw, erase], []), false).steps).toHaveLength(2); // the model did not say: as before
  });
  it("saying the board's name makes it an order, whatever the model judged", () => {
    expect(byAddressee(parsePlan([an("teaching"), zoom], []), true).steps).toHaveLength(1);
    expect(byAddressee(parsePlan([an("people"), draw], []), true).steps).toHaveLength(1);
  });
  it("namesBoard matches the whole name only, any case", () => {
    expect(namesBoard("Chalkify, zoom in", "Chalkify")).toBe(true);
    expect(namesBoard("ok chalkify erase it", "Chalkify")).toBe(true);
    expect(namesBoard("chalkified the board", "Chalkify")).toBe(false);
    expect(namesBoard("zoom in", "Chalkify")).toBe(false);
  });
});

describe("toPlan applies who it was said to", () => {
  it("teaching speech can't zoom; the same words with the board's name can", async () => {
    const { toPlan } = await import("@/server/gemini");
    const calls = [{ name: "analyze", args: { to: "teaching", heard: "x", plan: "y", sure: 0.9 } }, { name: "camera", args: { op: "zoom_in" } }];
    expect(toPlan(calls, { recent: "zoom in on a cell", fresh: "zoom in on a cell", board: [] }).steps).toEqual([]);
    expect(toPlan(calls, { recent: "Chalkify zoom in", fresh: "Chalkify zoom in", board: [] }).steps).toEqual([{ do: "camera", op: "zoom_in" }]);
  });
});

describe("parsePlan: asked by name, word fixes", () => {
  const analyze = (to: string, more: Record<string, unknown> = {}) => ({ name: "analyze", args: { to, heard: "h", plan: "p", sure: 0.9, ...more } });
  const board: BoardItem[] = [{ id: "shape:d", kind: "diagram", title: "Lemon rice", parts: [{ id: "r", label: "rice" }] }];
  const grow = { name: "add_to", args: { target: "s1", nodes: [{ id: "l", label: "lemon" }, { id: "p", label: "peanuts" }], edges: [] } };

  it("things nobody said are dropped while teaching, kept when they asked the board for them", () => {
    const said = { text: "Can you list the ingredients for this dish?" };
    expect(parsePlan([analyze("teaching"), grow], board, said).steps).toEqual([]);
    const asked = parsePlan([analyze("board"), grow], board, said).steps;
    expect(asked).toEqual([{ do: "add_to", target: { id: "shape:d" }, nodes: [{ id: "l", label: "lemon" }, { id: "p", label: "peanuts" }], edges: [] }]);
  });

  it("keeps real word fixes once each, at most FIXES.perAnswer, and drops broken or same-word ones", () => {
    const fixes = [
      { wrong: "polyogre", right: "Puliyogare" }, { wrong: "POLYOGRE", right: "Puliyogare rice" }, { wrong: "same", right: "Same" },
      { wrong: "", right: "x" }, "junk", { wrong: "a", right: "b" }, { wrong: "c", right: "d" }, { wrong: "e", right: "f" },
    ];
    const p = parsePlan([analyze("board", { fixes })], []);
    expect(p.fixes).toEqual([{ wrong: "polyogre", right: "Puliyogare" }, { wrong: "a", right: "b" }, { wrong: "c", right: "d" }]);
    expect(FIXES.perAnswer).toBe(3);
    expect(parsePlan([analyze("board", { fixes: [] })], []).fixes).toBeUndefined();
    expect(parsePlan([analyze("board", { fixes: "nope" })], []).fixes).toBeUndefined();
  });

  it("respell swaps whole words in any case and leaves the rest", () => {
    const f = { wrong: "polyogre", right: "Puliyogare" };
    expect(respell("How to make Polyogre today", f)).toBe("How to make Puliyogare today");
    expect(respell("polyogre", f)).toBe("Puliyogare");
    expect(respell("polyogres and polyogre.", f)).toBe("polyogres and Puliyogare.");
    expect(respell("nothing here", f)).toBeNull();
    expect(respell("a (b) c", { wrong: "(b)", right: "B" })).toBe("a B c");
  });

  it("fixSteps relabels headings, notes, shapes, diagram names and nodes with the wrong word, not what the plan already changes", () => {
    const items: BoardItem[] = [
      { id: "h", kind: "note", title: "How to make polyogre", heading: true },
      { id: "d", kind: "diagram", title: "Polyogre steps", parts: [{ id: "a", label: "boil rice" }, { id: "b", label: "add polyogre mix" }, { id: "c", label: "polyogre" }] },
      { id: "s", kind: "sketch", title: "Polyogre plate", parts: [{ id: "x", label: "polyogre" }] },
      { id: "o", kind: "shape", title: "polyogre box" }, // already relabelled by the plan: left alone
    ];
    const already: Step[] = [{ do: "change", target: { id: "d", part: "c" }, label: "Puliyogare" }, { do: "change", target: { ref: "n1" }, label: "x" }, { do: "change", target: { id: "h" }, size: "bigger" }, { do: "change", target: { id: "o" }, label: "polyogre box" }, { do: "erase", what: "last" }];
    expect(fixSteps([{ wrong: "polyogre", right: "Puliyogare" }], items, already)).toEqual([
      { do: "change", target: { id: "h" }, label: "How to make Puliyogare" },
      { do: "change", target: { id: "d" }, label: "Puliyogare steps" },
      { do: "change", target: { id: "d", part: "b" }, label: "add Puliyogare mix" },
    ]);
    expect(fixSteps([{ wrong: "zzz", right: "y" }], items, [])).toEqual([]);
    expect(fixSteps([{ wrong: "polyogre", right: "P" }], [{ id: "e", kind: "diagram", title: "x" }], [])).toEqual([]); // a diagram with no parts sent
    // Two fixes in one label, applied in turn.
    expect(fixSteps([{ wrong: "boil", right: "cook" }, { wrong: "rice", right: "ponni rice" }], [items[1]!], [])).toEqual([{ do: "change", target: { id: "d", part: "a" }, label: "cook ponni rice" }]);
  });
});

describe("parsePlan: annotate (a label with an arrow on what is already drawn)", () => {
  const INK = [{ id: "shape:ink1", where: "top left" as const }, { id: "shape:ink2", where: "middle" as const }];
  const said = { text: "and these lines here are the veins, and down at the bottom the stomata, the roots" };
  const notes = (calls: ToolCall[], s: { text: string } | undefined = said) => parsePlan([call("analyze", { to: "teaching", sure: 0.9 }), ...calls], BOARD, s, [], INK).steps;

  it("on a drawing, a part, a spot, or the speaker's ink (i1, i2); words trimmed", () => {
    expect(notes([
      call("annotate", { target: "s1", label: " veins " }),
      call("annotate", { target: "s1.u", label: "stomata", spot: "bottom" }),
      call("annotate", { target: "i2", label: "roots", spot: "bottom_left" }),
    ])).toEqual([
      { do: "annotate", target: { id: "shape:a" }, label: "veins" },
      { do: "annotate", target: { id: "shape:a", part: "u" }, label: "stomata", spot: "bottom" },
      { do: "annotate", target: { id: "shape:ink2" }, label: "roots", spot: "bottom_left" },
    ]);
  });

  it("a ref made earlier in the same answer works; an unknown spot is left out (the middle), not the label", () => {
    expect(notes([call("draw_shape", { ref: "c1", shape: "circle" }), call("annotate", { target: "c1", label: "veins", spot: "upside" })])[1]).toEqual({ do: "annotate", target: { ref: "c1" }, label: "veins" });
  });

  it("dropped: no such drawing or ink, no label, too many words, a label nobody said", () => {
    expect(notes([
      call("annotate", { target: "s9", label: "veins" }), call("annotate", { target: "i3", label: "veins" }), call("annotate", { target: "x", label: "veins" }),
      call("annotate", { target: "s1", label: "" }), call("annotate", { target: "s1" }), call("annotate", { target: "s1", label: "the many veins of this leaf" }),
      call("annotate", { target: "s1", label: "chloroplast" }), call("annotate", null),
    ])).toEqual([]);
  });

  it("a name nobody said is kept only when they asked the board itself to label it (asked by name)", () => {
    const asked = parsePlan([call("analyze", { to: "board", sure: 0.9 }), call("annotate", { target: "s1", label: "chloroplast" })], BOARD, { text: "can you label the parts" }).steps;
    expect(asked).toEqual([{ do: "annotate", target: { id: "shape:a" }, label: "chloroplast" }]);
    // No speech to check against (a replay of calls): kept.
    expect(parsePlan([call("annotate", { target: "s1", label: "chloroplast" })], BOARD).steps).toHaveLength(1);
  });

  it("at most NOTES.perAnswer labels per answer", () => {
    expect(notes(Array.from({ length: NOTES.perAnswer + 2 }, () => call("annotate", { target: "s1", label: "veins" })))).toHaveLength(NOTES.perAnswer);
  });

  it("their ink may be pointed at and zoomed to, never moved, changed, erased, grown or linked by the board", () => {
    expect(notes([call("animate", { target: "i1", motion: "point" }), call("camera", { op: "zoom_to", target: "i1" })])).toEqual([
      { do: "animate", target: { id: "shape:ink1" }, motion: "point" },
      { do: "camera", op: "zoom_to", target: { id: "shape:ink1" } },
    ]);
    expect(parsePlan([call("analyze", { to: "board", sure: 1 }), call("animate", { target: "i1", motion: "shake" }), call("erase", { what: "it", target: "i1" }), call("change", { target: "i1", size: "bigger" }), call("connect", { from: "i1", to: "s1" }), call("add_to", { target: "i1", nodes: [{ id: "a", label: "veins" }] }), call("camera", { op: "zoom_to" })], BOARD, said, [], INK).steps).toEqual([]);
  });
});

describe("parsePlan: code, and running it", () => {
  const CODE_BOARD: BoardItem[] = [...BOARD, { id: "shape:c", kind: "code", title: "Stack", parts: [{ id: "l1", label: "line 1: s = []" }] }];
  const asked = { text: "Can you write the code for a stack in Python and run it?" };
  const writeCode = (more: Record<string, unknown> = {}) => call("write", { style: "code", text: "```python\ns = []\ns.append(3)\n```", language: "Python", title: "Stack", ...more });

  it("writes code as clean lines with its title, language and notes on real lines", () => {
    expect(parsePlan([writeCode({ ref: "c", explain: [{ line: 2, note: "adds 3" }, { line: 9, note: "no such line" }, { line: 1, text: "text works too" }, "junk"] })], BOARD, asked).steps).toEqual([
      { do: "draw", ref: "c", item: { kind: "code", title: "Stack", language: "Python", lines: ["s = []", "s.append(3)"], notes: [{ line: 1, text: "text works too" }, { line: 2, text: "adds 3" }] } },
    ]);
  });

  it("names untitled code by its language, keeps its first line's indentation relative to the rest", () => {
    const s = parsePlan([call("write", { style: "code", text: "    x = 1\n        y = 2", language: "" })], BOARD, asked).steps[0] as Extract<Step, { do: "draw" }>;
    expect(s.item).toEqual({ kind: "code", title: "Code", language: "", lines: ["x = 1", "    y = 2"], notes: [] });
    const t = parsePlan([call("write", { style: "code", text: "x = 1", language: "Rust" })], BOARD, asked).steps[0] as Extract<Step, { do: "draw" }>;
    expect(t.item).toMatchObject({ title: "Rust code", language: "Rust" });
  });

  it("drops code that is empty, too long, or not asked for (speech about anything but code)", () => {
    expect(steps([writeCode({ text: "" })], asked)).toEqual([]);
    expect(steps([writeCode({ text: undefined })], asked)).toEqual([]);
    expect(steps([writeCode({ text: "x".repeat(120) })], asked)).toEqual([]);
    expect(steps([writeCode()], { text: "A stack is last in, first out, like a pile of plates." })).toEqual([]);
    expect(steps([writeCode()])).toHaveLength(1); // no speech to check (tests, warm-up): kept
  });

  it("never lets a note, heading or formula through longer than a formula", () => {
    expect(steps([call("write", { style: "note", text: "x".repeat(400) })])).toEqual([]);
    expect(steps([call("write", { style: "heading", text: "  Stacks  " })])).toEqual([{ do: "draw", item: { kind: "note", style: "heading", text: "Stacks" } }]);
  });

  it("runs only a code drawing (on the board or drawn in this answer), only when they asked to see it run", () => {
    const run = (target: string) => call("animate", { target, motion: "run" });
    expect(parsePlan([run("s3")], CODE_BOARD, asked).steps).toEqual([{ do: "animate", target: { id: "shape:c" }, motion: "run" }]);
    expect(parsePlan([run("s3.l1")], CODE_BOARD, asked).steps).toEqual([{ do: "animate", target: { id: "shape:c", part: "l1" }, motion: "run" }]);
    expect(parsePlan([writeCode({ ref: "c" }), run("c")], BOARD, asked).steps.map((s) => s.do)).toEqual(["draw", "animate"]);
    expect(parsePlan([run("s1")], CODE_BOARD, asked).steps).toEqual([]); // a diagram is not code
    expect(parsePlan([call("draw_shape", { ref: "c", shape: "circle" }), run("c")], BOARD, asked).steps.map((s) => s.do)).toEqual(["draw"]);
    expect(parsePlan([run("s3")], CODE_BOARD, { text: "This is the stack we wrote." }).steps).toEqual([]);
    expect(parsePlan([run("s3")], CODE_BOARD).steps).toHaveLength(1);
    expect(parsePlan([call("animate", { target: "s3", motion: "point" })], CODE_BOARD, { text: "look at this" }).steps).toHaveLength(1);
  });
});
