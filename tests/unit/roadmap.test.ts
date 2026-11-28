// The roadmap model (spec section 4, roadmap skill data rules). Every edge case in spec section 11.
import { describe, expect, it } from "vitest";
import { addedItems, addItem, clockOf, cover, coverTitle, coveredBy, coveredCount, cutTitle, EMPTY, fromNotes, fromOutline, fromTopics, linesOf, PANEL, panelView, plannedItems, ROADMAP, started, type Roadmap } from "@/board/roadmap";

const outline = (n: number) => Array.from({ length: n }, (_, i) => `Item ${i + 1}`).join("\n");
const states = (r: Roadmap) => r.items.map((i) => `${i.id}:${i.state}`);

describe("building a roadmap", () => {
  it("empty: no setup starts empty; an empty outline has no items", () => {
    expect(EMPTY).toEqual({ title: "", items: [] });
    expect(fromOutline("Water", "").items).toEqual([]);
    expect(fromOutline("Water", "\n  \n").items).toEqual([]);
  });

  it("from the teacher's outline: one item per line, in order, as todo; bullets and repeats dropped; the planned time kept", () => {
    const r = fromOutline("The water cycle", "- Evaporation\n2. Condensation\n\n* Rain\nrain", 15);
    expect(r).toEqual({
      title: "The water cycle", plannedMin: 15,
      items: [
        { id: "r1", title: "Evaporation", from: "plan", state: "todo" },
        { id: "r2", title: "Condensation", from: "plan", state: "todo" },
        { id: "r3", title: "Rain", from: "plan", state: "todo" },
      ],
    });
  });

  it(`12 items fit; a 13th is dropped (at most ${ROADMAP.planned} planned)`, () => {
    expect(fromOutline("x", outline(12)).items).toHaveLength(12);
    expect(fromOutline("x", outline(13)).items.map((i) => i.title).at(-1)).toBe("Item 12");
  });

  it(`long titles are cut to ${ROADMAP.titleWords} words, at a word`, () => {
    expect(cutTitle("How the request travels from the browser to the server")).toBe("How the request travels from");
    expect(fromOutline("A very long lesson title that goes on", "x").title).toBe("A very long lesson title");
    expect(cutTitle("  ")).toBe("");
  });

  it(`from research notes: the usual order, then the key things, at most ${ROADMAP.fromNotes}`, () => {
    const notes = { topic: "Water", order: ["Evaporation", "Condensation"], things: [{ label: "Sun" }, { label: "evaporation" }, ...Array.from({ length: 10 }, (_, i) => ({ label: `Thing ${i}` }))], links: [], sources: [] };
    const r = fromNotes("Water", notes, 20);
    expect(r.items.map((i) => i.title)).toEqual(["Evaporation", "Condensation", "Sun", "Thing 0", "Thing 1", "Thing 2", "Thing 3", "Thing 4"]);
    expect(r.plannedMin).toBe(20);
    expect(fromNotes("Water", { ...notes, order: [], things: [] }).items).toEqual([]);
  });

  it("from a demo's talk topics", () => {
    expect(fromTopics("Chalkify", ["How it listens", "How it draws"], 10).items.map((i) => i.title)).toEqual(["How it listens", "How it draws"]);
    expect(fromTopics("Chalkify", []).plannedMin).toBeUndefined();
  });

  it("the model reads each item's id, title and state", () => {
    expect(linesOf(fromOutline("x", "A\nB"))).toEqual([{ id: "r1", title: "A", state: "todo" }, { id: "r2", title: "B", state: "todo" }]);
  });
});

describe("coverage", () => {
  const r = fromOutline("Water", "Evaporation\nCondensation\nPrecipitation\nCollection");

  it("analyze covers counts when the answer is at least 0.6 sure: said in their own words counts", () => {
    expect(coveredBy(r, { covers: ["r2"], sure: 0.6, fresh: "the vapour cools into droplets", drew: false })).toEqual(["r2"]);
    expect(coveredBy(r, { covers: ["r2"], sure: 0.59, fresh: "the vapour cools into droplets", drew: true })).toEqual([]);
    expect(coveredBy(r, { sure: 0.9, fresh: "x", drew: true })).toEqual([]);
  });

  it("the title said in FRESH covers it only when a drawing was made", () => {
    expect(coveredBy(r, { sure: 0.9, fresh: "Now precipitation: rain and snow.", drew: true })).toEqual(["r3"]);
    expect(coveredBy(r, { sure: 0.9, fresh: "Now precipitation: rain and snow.", drew: false })).toEqual([]);
  });

  it("the newest covered item is now; the one before it is done, with its times", () => {
    const a = cover(r, ["r1"], 100);
    expect(states(a)).toEqual(["r1:now", "r2:todo", "r3:todo", "r4:todo"]);
    expect(a.items[0]).toMatchObject({ startedAt: 100 });
    const b = cover(a, ["r2"], 200);
    expect(states(b)).toEqual(["r1:done", "r2:now", "r3:todo", "r4:todo"]);
    expect(b.items[0]).toMatchObject({ startedAt: 100, doneAt: 200 });
    expect(a).not.toBe(b);
    expect(states(a)).toEqual(["r1:now", "r2:todo", "r3:todo", "r4:todo"]); // the old one is unchanged
  });

  it("out of order: the one covered last is now; never backwards (a done item covered again stays done)", () => {
    const a = cover(r, ["r3"], 1);
    const b = cover(a, ["r1"], 2);
    expect(states(b)).toEqual(["r1:now", "r2:todo", "r3:done", "r4:todo"]);
    expect(cover(b, ["r3"], 3)).toBe(b);
    expect(cover(b, ["r9"], 3)).toBe(b);
  });

  it("several in one answer: the last is now, the rest done", () => {
    expect(states(cover(r, ["r1", "r2"], 5))).toEqual(["r1:done", "r2:now", "r3:todo", "r4:todo"]);
  });

  it("all covered", () => {
    const all = cover(r, ["r1", "r2", "r3", "r4"], 9);
    expect(coveredCount(all)).toBe(4);
    expect(states(all).at(-1)).toBe("r4:now");
  });

  it("a demo topic's cue covers the item with its title", () => {
    expect(states(coverTitle(fromTopics("x", ["How it listens", "How it draws"]), "How it draws", 1))).toEqual(["r1:todo", "r2:now"]);
  });
});

describe("added items", () => {
  const r = fromOutline("Water", "Evaporation\nRain");

  it("a heading or diagram that matches no item adds one, as now; one that matches adds nothing", () => {
    const a = addItem(cover(r, ["r1"], 1), "Clouds and weather", 2);
    expect(a.items.at(-1)).toEqual({ id: "r3", title: "Clouds and weather", from: "added", state: "now", startedAt: 2 });
    expect(states(a)).toEqual(["r1:done", "r2:todo", "r3:now"]);
    expect(addItem(a, "Rain", 3)).toBe(a);
    expect(addItem(a, "evaporation of water", 3)).toBe(a);
    expect(addItem(a, "", 3)).toBe(a);
  });

  it(`added 1 to 5: at most ${ROADMAP.added}; a fifth replaces the oldest added, keeping its id; no duplicates`, () => {
    let x = r;
    for (const [i, t] of ["Clouds", "Snow", "Hail", "Fog"].entries()) x = addItem(x, t, i);
    expect(addedItems(x).map((i) => `${i.id} ${i.title}`)).toEqual(["r3 Clouds", "r4 Snow", "r5 Hail", "r6 Fog"]);
    x = addItem(x, "Dew", 9);
    expect(addedItems(x).map((i) => `${i.id} ${i.title}`)).toEqual(["r4 Snow", "r5 Hail", "r6 Fog", "r3 Dew"]);
    expect(addItem(x, "Fog", 10)).toBe(x); // duplicate
    expect(plannedItems(x)).toHaveLength(2);
  });

  it("with no setup, headings build the roadmap from empty", () => {
    expect(addItem(EMPTY, "Photosynthesis", 1).items).toEqual([{ id: "r1", title: "Photosynthesis", from: "added", state: "now", startedAt: 1 }]);
  });
});

describe("what the panel shows", () => {
  it("up to 8 rows: everything, planned then added", () => {
    const r = addItem(cover(fromOutline("x", outline(6)), ["r1"], 1), "Extra topic", 2);
    const v = panelView(r);
    expect(v.folded).toBe(0);
    expect(v.planned.map((i) => i.id)).toEqual(["r1", "r2", "r3", "r4", "r5", "r6"]);
    expect(v.added.map((i) => i.title)).toEqual(["Extra topic"]);
  });

  it(`over ${PANEL.foldOver} rows: done items fold into a count; now and todo stay`, () => {
    const r = addItem(cover(cover(fromOutline("x", outline(10)), ["r1", "r2", "r3"], 1), ["r4"], 2), "Added one", 3);
    const v = panelView(r);
    expect(v.folded).toBe(4); // r1..r4 done (r4 was now until the added item)
    expect(v.planned.map((i) => i.id)).toEqual(["r5", "r6", "r7", "r8", "r9", "r10"]);
    expect(v.added.map((i) => i.state)).toEqual(["now"]);
  });

  it("times from the talk's start, as m:ss; the start is kept from the first time", () => {
    expect(clockOf(65_000 + 1000, 1000)).toBe("1:05");
    expect(clockOf(500, 1000)).toBe("0:00");
    expect(clockOf(undefined, 1000)).toBe("");
    expect(clockOf(5, undefined)).toBe("");
    const a = started(EMPTY, 10);
    expect(a.startedAt).toBe(10);
    expect(started(a, 20)).toBe(a);
  });
});
