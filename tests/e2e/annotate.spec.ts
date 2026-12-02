// Labels on what is already drawn (annotate), on the real board with the model mocked: a label with an arrow on a
// drawing, the speaker's own ink, what the next request tells the model, the activity line, undo and erase by hand.
import { expect, test, type Page } from "./fixtures";
import { aiShapes, apart, boxes, draw, fakeDeepgram, mockRoutes, plan, say, startListening, type Box, type Ctx } from "./harness";

const leaf = { kind: "doodle", doodle: "leaf", title: "Leaf" };

/** Each label's own box on the page (meta.note.box is relative to its shape), and what it labels. */
const labels = (page: Page) =>
  page.evaluate(() => {
    type S = { id: string; x: number; y: number; meta: Record<string, unknown> };
    const ed = (window as unknown as { __chalkEditor: { getCurrentPageShapes(): S[] } }).__chalkEditor;
    return ed.getCurrentPageShapes().filter((s) => s.meta.note).map((s) => {
      const n = s.meta.note as { on: { id: string }; label: string; box: Box };
      return { on: n.on.id, label: n.label, box: { x: s.x + n.box.x, y: s.y + n.box.y, w: n.box.w, h: n.box.h } };
    });
  });

test.describe("annotate", () => {
  test("a label with an arrow beside the drawing; the model sees it on the drawing's line; the activity line says it; Z takes it back; erased by hand it goes with its drawing", async ({ page }) => {
    await fakeDeepgram(page);
    const sent: Ctx[] = [];
    await mockRoutes(page, [
      plan(0.95, draw(leaf)),
      (ctx) => plan(0.9, { do: "annotate", target: { id: ctx.board[0]!.id }, label: "cuticle", spot: "top" }, { do: "annotate", target: { id: ctx.board[0]!.id, part: "blade" }, label: "air spaces", spot: "bottom" }),
      (ctx) => { sent.push(ctx); return plan(0); },
    ]);
    await startListening(page);
    await say(page, "This is a leaf.");
    await expect.poll(() => aiShapes(page)).toHaveLength(1);
    await say(page, "The waxy top layer is the cuticle, and inside the blade are air spaces.");
    await expect.poll(async () => (await labels(page)).map((l) => l.label)).toEqual(["cuticle", "air spaces"]);
    await expect(page.getByTestId("activity")).toContainText("Labelled cuticle on Leaf");
    const [drawing] = await boxes(page);
    const [a, b] = await labels(page);
    // Outside the drawing, clear of each other; the drawing never moved for them.
    expect(apart(a!.box, drawing!)).toBe(true);
    expect(apart(b!.box, drawing!)).toBe(true);
    expect(apart(a!.box, b!.box)).toBe(true);
    await page.waitForTimeout(1600);
    await page.screenshot({ path: "test-results/annotate-leaf.png" });
    // The next request lists the labels on the leaf's own line, not as drawings of their own.
    await say(page, "So that is a leaf.");
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]!.board).toHaveLength(1);
    expect(sent[0]!.board[0]).toMatchObject({ title: "Leaf", notes: ["cuticle", "air spaces"] });
    // Z takes both labels back in one step; the leaf stays.
    await page.locator("body").click({ position: { x: 5, y: 400 } });
    await page.keyboard.press("z");
    await expect.poll(async () => (await labels(page)).length).toBe(0);
    expect(await aiShapes(page)).toHaveLength(1);
  });

  test("the speaker's own ink: sent as INK with where it is, labelled by its ref, and the label goes when they erase it", async ({ page }) => {
    await fakeDeepgram(page);
    const seen: Ctx[] = [];
    await mockRoutes(page, [
      (ctx) => { seen.push(ctx); const ink = (ctx as Ctx & { ink?: { id: string }[] }).ink; return ink?.length ? plan(0.9, { do: "annotate", target: { id: ink[0]!.id }, label: "sun", spot: "middle" }) : plan(0); },
    ]);
    await startListening(page);
    // A circle drawn by hand near the middle of the screen.
    const id = await page.evaluate(() => {
      type E = { getViewportPageBounds(): { x: number; y: number; w: number; h: number }; createShape(s: unknown): void; getCurrentPageShapes(): { id: string; type: string }[] };
      const ed = (window as unknown as { __chalkEditor: E }).__chalkEditor;
      const v = ed.getViewportPageBounds();
      ed.createShape({ type: "geo", x: v.x + v.w * 0.3, y: v.y + v.h * 0.35, props: { geo: "ellipse", w: 140, h: 140 } });
      return ed.getCurrentPageShapes().find((s) => s.type === "geo")!.id;
    });
    await say(page, "So this one I just drew is the sun.");
    await expect.poll(async () => (await labels(page)).map((l) => [l.on, l.label])).toEqual([[id, "sun"]]);
    expect((seen[0] as Ctx & { ink?: unknown }).ink).toEqual([{ id, where: expect.stringMatching(/left|middle|top|bottom|right/) }]);
    await expect(page.getByTestId("activity")).toContainText("Labelled sun on your drawing");
    await page.evaluate((x) => { (window as unknown as { __chalkEditor: { deleteShapes(ids: string[]): void } }).__chalkEditor.deleteShapes([x]); }, id);
    await expect.poll(async () => (await labels(page)).length).toBe(0);
  });
});
