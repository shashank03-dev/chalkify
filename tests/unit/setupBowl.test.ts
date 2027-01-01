// The drop zone's state (src/setup/bowl.ts): pieces in and out, the result and its undo, warnings, and what Go writes
// for the board (a lesson's roadmap and notes, a demo's pack, or the pieces for the board to finish).
import { describe, expect, it } from "vitest";
import { addPieces, BOWL_KEY, change, emptyBowl, finishOnBoard, keep, loadBowl, NOTES_KEY, notesFor, openBoard, PENDING_KEY, removePiece, saveBowl, setResult, takePending, toSend, undo, warnings, withTyped, draftOf, type Bowl } from "@/setup/bowl";
import { PACK_KEY, draftToPack, type DemoForm } from "@/setup/demo";
import type { Piece } from "@/setup/drop";
import type { Understood } from "@/setup/understand";
import { fromOutline } from "@/board/roadmap";

const mem = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };
const broken = { getItem: () => null, setItem: () => { throw new Error("full"); }, removeItem: () => { throw new Error("blocked"); } };
const piece = (name: string, text = "words", kind: Piece["kind"] = "text"): Piece => ({ id: `id-${name}`, name, kind, text });
const lesson: Understood = { kind: "lesson", title: "Water", summary: "A lesson", warnings: [{ name: "pasta.pdf", why: "pasta" }, { name: "gone.pdf", why: "x" }], lesson: { title: "Water", audience: "Year 7", roadmap: fromOutline("Water", "Rain\nSnow"), notes: { topic: "Water", things: [{ label: "Sun" }, { label: "Sea" }], links: [], order: [], sources: [] } } };
const form: DemoForm = { product: "Acme", oneLiner: "Pays", audience: "", minutes: "6", script: "", url: "" };
const pack = draftToPack({ parts: [{ id: "phone", label: "Phone", picture: "phone", source: "script", inferred: false }], topics: [{ title: "How it pays", cues: [], kind: "flow" }, { title: "Hello", cues: [], kind: "opening" }] }, form).pack;
const demo: Understood = { kind: "demo", title: "Acme", summary: "A demo", warnings: [], demo: { pack, pending: [] } };

describe("the bowl", () => {
  it("is kept for the tab: a refresh gets it back; a broken one starts again; storage that refuses is fine", () => {
    const s = mem();
    const b = loadBowl(s, () => "abcdef0123456789");
    expect(b).toEqual({ session: "talk-abcdef012345", pieces: [], refused: [], result: null, history: [], kept: [] });
    saveBowl(s, { ...b, pieces: [piece("a.md")] });
    expect(loadBowl(s).pieces).toHaveLength(1);
    s.setItem(BOWL_KEY, "{nope");
    expect(loadBowl(s, () => "x".repeat(16)).session).toBe("talk-xxxxxxxxxxxx");
    s.setItem(BOWL_KEY, JSON.stringify({ session: 3 }));
    expect(loadBowl(s).pieces).toEqual([]);
    expect(() => saveBowl(broken, b)).not.toThrow();
    expect(emptyBowl().session.startsWith("talk-")).toBe(true);
  });
  it("pieces in (never the same twice; a refusal replaced by the newer one), and out", () => {
    let b = addPieces(emptyBowl(), [piece("a.md"), piece("b.md")], [{ name: "old.ppt", why: "old_office" }]);
    b = addPieces(b, [piece("a.md"), { ...piece("a.md", "other words"), id: "id-2" }], [{ name: "old.ppt", why: "unsupported" }]);
    expect(b.pieces.map((p) => p.text)).toEqual(["words", "words", "other words"]);
    expect(b.refused).toEqual([{ name: "old.ppt", why: "unsupported" }]);
    expect(removePiece(b, "id-b.md").pieces.map((p) => p.name)).toEqual(["a.md", "a.md"]);
    expect(toSend(b).map((p) => p.name)).toEqual(["a.md", "b.md", "a.md"]);
  });
  it("a result, changes to it (each undoable), and warnings only for pieces still there and not kept", () => {
    let b: Bowl = addPieces(emptyBowl(), [piece("pasta.pdf"), piece("notes.md")]);
    expect(change(b, lesson).result).toBe(lesson); // the first result has nothing to undo
    b = setResult(b, lesson);
    expect(warnings(b)).toEqual([{ name: "pasta.pdf", why: "pasta", id: "id-pasta.pdf" }]);
    expect(warnings(keep(keep(b, "pasta.pdf"), "pasta.pdf"))).toEqual([]);
    expect(warnings(removePiece(b, "id-pasta.pdf"))).toEqual([]);
    expect(warnings(emptyBowl())).toEqual([]);
    const edited = change(b, { ...lesson, title: "Rain" });
    expect(edited.result!.title).toBe("Rain");
    expect(undo(edited).result!.title).toBe("Water");
    expect(undo(undo(edited))).toEqual(undo(edited));
    expect(setResult(edited, demo).history).toEqual([]);
  });
  it("a half-done setup is offered back on home by name: the analysis's title, else what they typed, else the first file", () => {
    const typed = withTyped(emptyBowl(), "How photosynthesis works\nfor year 9")!;
    expect(draftOf(JSON.stringify(typed))).toEqual({ n: 1, title: "How photosynthesis works" });
    expect(draftOf(JSON.stringify(setResult(typed, lesson)))).toEqual({ n: 1, title: "Water" });
    expect(draftOf(JSON.stringify(withTyped(emptyBowl(), "x".repeat(80))))!.title).toBe(`${"x".repeat(59)}…`);
    expect(draftOf(JSON.stringify(addPieces(emptyBowl(), [piece("deck.pptx")])))).toEqual({ n: 1, title: "deck.pptx" });
    expect([draftOf(null), draftOf("{nope"), draftOf(JSON.stringify(emptyBowl())), draftOf(JSON.stringify({ pieces: "x" }))]).toEqual([null, null, null, null]);
  });
  it("typed words become the typed piece and its links, replacing the old ones; the same words change nothing", () => {
    const b = addPieces(emptyBowl(), [piece("deck.pptx")]);
    const typed = withTyped(b, "Water cycle, see acme.com")!;
    expect(typed.pieces.map((p) => [p.kind, p.text])).toEqual([["typed", "Water cycle, see acme.com"], ["link", "https://acme.com/"], ["text", "words"]]);
    expect(withTyped(typed, "Water cycle, see acme.com")).toBeNull();
    expect(withTyped(typed, "  ")!.pieces.map((p) => p.name)).toEqual(["deck.pptx"]);
    expect(withTyped(b, "")).toBeNull();
  });
});

describe("Go", () => {
  it("a setup whose board was opened is not offered as unfinished; one never opened is", () => {
    const b = withTyped({ ...emptyBowl(), session: "talk-9" }, "How card payments work")!;
    expect(draftOf(JSON.stringify(b))).toEqual({ n: 1, title: "How card payments work" });
    expect(draftOf(JSON.stringify({ ...b, opened: true }))).toBeNull();
  });

  it("a lesson: its roadmap and notes (with who is watching) wait for the board", () => {
    const s = mem(), l = mem();
    const b = setResult(addPieces(emptyBowl(), [piece("notes.md")]), lesson);
    expect(openBoard(s, l, { ...b, session: "talk-1" }, false)).toBe("/board?s=talk-1");
    expect(JSON.parse(s.m.get("chalkify:roadmap:talk-1")!).items.map((i: { title: string }) => i.title)).toEqual(["Rain", "Snow"]);
    expect(notesFor(s, "talk-1")).toEqual({ topic: "Water", text: "Water: Sun, Sea\naudience: Year 7 (draw and label for them)" });
    expect(s.m.has(PENDING_KEY("talk-1"))).toBe(false);
  });
  it("a demo: its checked pack (and its topics as the roadmap); a pack that fails its checks is not left; an old pack is cleared", () => {
    const s = mem(), l = mem();
    l.setItem(PACK_KEY("talk-2"), "old");
    openBoard(s, l, { ...emptyBowl(), session: "talk-2", result: demo }, false);
    expect(JSON.parse(l.m.get(PACK_KEY("talk-2"))!).product.name).toBe("Acme");
    expect(JSON.parse(s.m.get("chalkify:roadmap:talk-2")!)).toMatchObject({ title: "Acme", plannedMin: 6, items: [{ title: "How it pays" }] });
    openBoard(s, l, { ...emptyBowl(), session: "talk-2", result: { ...demo, demo: { pack: { ...pack, schema: 9 } as never, pending: [] } } }, false);
    expect(l.m.has(PACK_KEY("talk-2"))).toBe(false);
  });
  it("still analysing (or never analysed): the pieces wait for the board to finish; nothing at all is just the board", () => {
    const s = mem(), l = mem();
    openBoard(s, l, { ...setResult(addPieces(emptyBowl(), [piece("a.md")]), lesson), session: "t" }, true);
    expect(JSON.parse(s.m.get(PENDING_KEY("t"))!)).toEqual([{ name: "a.md", kind: "text", text: "words" }]);
    openBoard(s, l, { ...addPieces(emptyBowl(), [piece("a.md")]), session: "u" }, false);
    expect(s.m.has(PENDING_KEY("u"))).toBe(true);
    openBoard(s, l, { ...emptyBowl(), session: "v" }, false);
    expect(s.m.has(PENDING_KEY("v"))).toBe(false);
    expect(openBoard(broken, broken, { ...emptyBowl(), session: "w", result: lesson }, true)).toBe("/board?s=w");
  });
  it("on the board: the pieces are taken once; the finished analysis is written as Go would and handed back", () => {
    const s = mem(), l = mem();
    s.setItem(PENDING_KEY("t"), JSON.stringify([{ name: "a", kind: "text", text: "x" }]));
    expect(takePending(s, "t")).toHaveLength(1);
    expect(takePending(s, "t")).toBeNull();
    s.setItem(PENDING_KEY("t"), "[]");
    expect(takePending(s, "t")).toBeNull();
    s.setItem(PENDING_KEY("t"), "{bad");
    expect(takePending(s, "t")).toBeNull();
    expect(finishOnBoard(s, l, "t", lesson)).toMatchObject({ notes: { topic: "Water" }, roadmap: { title: "Water" } });
    expect((finishOnBoard(s, l, "t", demo).pack as { product: { name: string } }).product.name).toBe("Acme");
    expect(finishOnBoard(s, l, "t", { ...demo, demo: { pack: { ...pack, schema: 9 } as never, pending: [] } })).toEqual({});
    expect(finishOnBoard(s, l, "t", { ...lesson, lesson: undefined })).toEqual({});
  });
  it("notes that don't read are no notes", () => {
    const s = mem();
    expect(notesFor(s, "x")).toBeNull();
    s.setItem(NOTES_KEY("x"), "{bad");
    expect(notesFor(s, "x")).toBeNull();
    s.setItem(NOTES_KEY("x"), JSON.stringify({ topic: 1, text: "t" }));
    expect(notesFor(s, "x")).toBeNull();
  });
});
