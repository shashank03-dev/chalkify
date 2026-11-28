// Co-presenter features on the real board (spec docs/superpowers/specs/2026-11-27-co-presenter-design.md), with the
// model mocked: second takes, callbacks, corrections, the roadmap panel.
import { expect, test, type Page } from "@playwright/test";
import { aiShapes, apart, boxes, draw, fakeDeepgram, mockRoutes, plan, say, startListening, type Ctx } from "./harness";


const flow = { kind: "diagram", title: "Blood flow", nodes: [{ id: "h", label: "heart", icon: "heart" }, { id: "l", label: "lungs" }, { id: "b", label: "body" }], edges: [{ from: "h", to: "l" }, { from: "h", to: "b" }] };
const heartDoodle = { kind: "doodle", doodle: "heart", title: "Heart as a pump" };

/** Every AI shape's meta, in board order. */
const metas = (page: Page) =>
  page.evaluate(() => {
    type S = { id: string; meta: Record<string, unknown> };
    const ed = (window as unknown as { __chalkEditor: { getCurrentPageShapes(): S[] } }).__chalkEditor;
    return ed.getCurrentPageShapes().filter((s) => s.meta.origin === "ai").sort((a, b) => Number(a.meta.appear_at) - Number(b.meta.appear_at)).map((s): Record<string, unknown> & { id: string } => ({ ...s.meta, id: s.id }));
  });

test.describe("second take", () => {
  test("re-explained in a new form: drawn right of the original with a dashed 'or' link; the board says which take it is; Z takes it back; erased by hand, the link goes and the take stays", async ({ page }) => {
    await fakeDeepgram(page);
    const sent: Ctx[] = [];
    await mockRoutes(page, [
      plan(0.95, draw(flow)),
      (ctx) => ({ ...plan(0.9, draw(heartDoodle)), retakeOf: { id: ctx.board[0]!.id } }),
      (ctx) => { sent.push(ctx); return plan(0); },
      (ctx) => ({ ...plan(0.9, draw(heartDoodle)), retakeOf: { id: ctx.board[0]!.id } }),
    ]);
    await startListening(page);
    await say(page, "The heart pumps blood to the lungs and to the body.");
    await expect.poll(() => aiShapes(page)).toHaveLength(1);
    await say(page, "Let me put it differently: think of the heart as a pump.");
    await expect.poll(() => aiShapes(page)).toHaveLength(3);
    const [orig, take, link] = await boxes(page);
    expect(take!.x).toBeGreaterThan(orig!.x + orig!.w); // right of it
    expect(apart(orig!, take!)).toBe(true);
    expect(link!.svg).toContain('aria-label="or"');
    const m = await metas(page);
    expect(m[1]).toMatchObject({ take_of: orig!.id, take: 1 });
    expect(m[2]).toMatchObject({ style: "or" });
    await page.waitForTimeout(1600);
    await page.screenshot({ path: "test-results/copresenter-take.png" });
    // Both are framed left of the open roadmap panel: no edge sits under it (seen live once, a take partly off-screen).
    const panelLeft = (await page.getByTestId("side-panel").boundingBox())!.x;
    const rightEdge = await page.evaluate((ids) => {
      type E = { getShapePageBounds(id: string): { maxX: number; minX: number } ; pageToScreen(p: { x: number; y: number }): { x: number } };
      const ed = (window as unknown as { __chalkEditor: E }).__chalkEditor;
      return Math.max(...ids.map((id) => ed.pageToScreen({ x: ed.getShapePageBounds(id).maxX, y: 0 }).x));
    }, [orig!.id, take!.id]);
    expect(rightEdge).toBeLessThanOrEqual(panelLeft);
    // The next request tells the model it is take 1 of the diagram.
    await say(page, "So that is the idea.");
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]!.board[1]).toMatchObject({ takeOf: orig!.id, take: 1 });
    // Z takes back the take and its link in one step.
    await page.locator("body").click({ position: { x: 5, y: 400 } });
    await page.keyboard.press("z");
    await expect.poll(() => aiShapes(page)).toHaveLength(1);
    // Again, then the original erased by hand: the take stays, its link goes.
    await say(page, "In other words, a pump.");
    await expect.poll(() => aiShapes(page)).toHaveLength(3);
    await page.evaluate((id) => {
      const ed = (window as unknown as { __chalkEditor: { deleteShapes(ids: string[]): void } }).__chalkEditor;
      ed.deleteShapes([id]);
    }, orig!.id);
    await expect.poll(async () => (await boxes(page)).map((b) => b.title)).toEqual(["Heart as a pump"]);
  });
});

const cell = { kind: "diagram", title: "Cell", nodes: [{ id: "n", label: "nucleus" }, { id: "m", label: "membrane" }], edges: [{ from: "m", to: "n" }] };
const energy = { kind: "diagram", title: "Energy", nodes: [{ id: "f", label: "food" }, { id: "a", label: "ATP" }], edges: [{ from: "f", to: "a" }] };
/** Page bounds on screen right now. */
const viewport = (page: Page) => page.evaluate(() => (window as unknown as { __chalkEditor: { getViewportPageBounds(): { x: number; y: number; w: number; h: number } } }).__chalkEditor.getViewportPageBounds());

test.describe("redraw", () => {
  test("told a drawing is wrong: the new one is drawn where it was, keeps its arrow, the old one goes; one Z puts it all back", async ({ page }) => {
    await fakeDeepgram(page);
    const sundial = { id: "sketch-sundial", title: "Sundial", tags: [], w: 300, h: 220, parts: [
      { id: "dial", label: "dial", draw: [["e", 150, 160, 140, 50]] },
      { id: "gnomon", label: "gnomon", draw: [["p", "M150 160 L150 30 L230 160 Z", { w: "bold" }]] },
    ] };
    await mockRoutes(page, [
      plan(0.95, draw({ kind: "diagram", title: "Sundial", nodes: [{ id: "s", label: "sundial", icon: "sun" }], edges: [] })),
      plan(0.95, draw({ kind: "note", style: "text", text: "Time" })),
      (ctx) => plan(0.9, { do: "connect", from: { id: ctx.board[0]!.id }, to: { id: ctx.board[1]!.id } }),
      // As the server sends it: the model's own erase of the old one is already dropped (plan.ts).
      (ctx) => ({ ...plan(0.9, draw({ kind: "sketch", title: "Sundial", sketch: sundial })), redrawOf: { id: ctx.board[0]!.id } }),
    ]);
    await startListening(page);
    await say(page, "Before clocks there was the sundial.");
    await expect.poll(() => aiShapes(page)).toHaveLength(1);
    await say(page, "It tells the time.");
    await expect.poll(() => aiShapes(page)).toHaveLength(2);
    await say(page, "The sundial shows the time.");
    await expect.poll(() => aiShapes(page)).toHaveLength(3);
    const before = await boxes(page);
    const old = before.find((b) => b.title === "Sundial")!;
    await say(page, "That picture is wrong, a sundial is a flat dial with a triangle.");
    await expect.poll(async () => (await metas(page)).some((m) => m.ai_kind === "sketch")).toBe(true);
    const after = await boxes(page);
    expect(after.map((b) => b.title).sort()).toEqual(["Sundial", "Sundial to Time", "Time"].sort());
    const now = after.find((b) => b.title === "Sundial")!;
    expect(now.id).not.toBe(old.id);
    // Centred where the old one was (within a pixel), and the arrow now starts at it.
    expect(Math.abs(now.x + now.w / 2 - (old.x + old.w / 2))).toBeLessThan(1);
    expect(Math.abs(now.y + now.h / 2 - (old.y + old.h / 2))).toBeLessThan(1);
    expect((await metas(page)).find((m) => m.title === "Sundial to Time")!.ends).toEqual([{ id: now.id }, { id: before.find((b) => b.title === "Time")!.id }]);
    await page.waitForTimeout(800);
    await page.screenshot({ path: "test-results/copresenter-redraw.png" });
    await page.locator("body").click({ position: { x: 5, y: 400 } });
    await page.keyboard.press("z");
    await expect.poll(async () => (await boxes(page)).map((b) => b.id).sort()).toEqual(before.map((b) => b.id).sort());
    expect((await metas(page)).some((m) => m.ai_kind === "sketch")).toBe(false);
  });
});

test.describe("callbacks", () => {
  test("on screen: the board rings it; off screen: a small copy comes beside the newest with one link, and a click on the copy shows the original", async ({ page }) => {
    await fakeDeepgram(page);
    await mockRoutes(page, [
      plan(0.95, draw(cell)),
      plan(0.95, draw(energy)),
      (ctx) => ({ ...plan(0.9, { do: "animate", target: { id: ctx.board[0]!.id }, motion: "point" }), recalls: { id: ctx.board[0]!.id } }),
      (ctx) => ({ ...plan(0.9, { do: "animate", target: { id: ctx.board[0]!.id }, motion: "point" }), recalls: { id: ctx.board[0]!.id } }),
    ]);
    await startListening(page);
    await say(page, "A cell has a nucleus inside a membrane.");
    await expect.poll(() => aiShapes(page)).toHaveLength(1);
    await say(page, "Food becomes ATP.");
    await expect.poll(() => aiShapes(page)).toHaveLength(2);
    await page.waitForTimeout(800);
    // Both on screen: ring the cell, nothing new drawn.
    await say(page, "Remember the cell from earlier?");
    await expect(page.getByTestId("activity")).toContainText("Pointed at Cell");
    expect(await aiShapes(page)).toHaveLength(2);
    // Pan down at 100% so the cell is just off the top of the screen. (Zoomed right in, a 40% copy would take more
    // than a quarter of the view and the board would ring it instead: that is the 25% rule.)
    const [c, e] = await boxes(page);
    await page.evaluate((b) => {
      const ed = (window as unknown as { __chalkEditor: { getCamera(): { x: number }; setCamera(c: unknown): void } }).__chalkEditor;
      ed.setCamera({ x: ed.getCamera().x, y: -(b.y + b.h + 5), z: 1 });
    }, c!);
    const v = await viewport(page);
    expect(apart(c!, v)).toBe(true);
    await say(page, "Like the cell we saw at the start.");
    await expect(page.getByTestId("activity")).toContainText("Brought a small copy of Cell");
    await expect.poll(() => aiShapes(page)).toHaveLength(4); // the copy and its link
    const m = await metas(page);
    const copy = m.find((x) => x.copy_of)!;
    expect(copy.copy_of).toBe(c!.id);
    const k = (await boxes(page)).find((b) => b.id === copy.id)!;
    expect(k.w).toBeCloseTo(c!.w * 0.4, 0);
    expect(k.x).toBeGreaterThan(e!.x + e!.w); // beside the newest
    await page.waitForTimeout(1600);
    await page.screenshot({ path: "test-results/copresenter-callback-copy.png" });
    // A click on the copy brings the original into view.
    const at = await page.evaluate((b) => (window as unknown as { __chalkEditor: { pageToScreen(p: { x: number; y: number }): { x: number; y: number } } }).__chalkEditor.pageToScreen({ x: b.x + b.w / 2, y: b.y + b.h / 2 }), k);
    await page.mouse.click(at.x, at.y);
    await expect.poll(async () => { const now = await viewport(page); return !apart(c!, now); }).toBe(true);
    // Z takes the copy and its link back in one step.
    await page.keyboard.press("Escape");
    await page.locator("body").click({ position: { x: 5, y: 400 } });
    await page.keyboard.press("z");
    await expect.poll(() => aiShapes(page)).toHaveLength(2);
  });

  test("clean-board limits: a second arrow between the same pair is left out; growing past 8 nodes starts a new diagram linked once; the model sees OLDER drawings", async ({ page }) => {
    await fakeDeepgram(page);
    const nodes = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ id: `k${from + i}`, label: `step ${from + i}` }));
    const big = { kind: "diagram", title: "Pipeline", nodes: nodes(7), edges: [] };
    const sent: Ctx[] = [];
    await mockRoutes(page, [
      plan(0.95, draw(cell, { ref: "c" }), draw(energy, { ref: "e" }), { do: "connect", from: { ref: "c" }, to: { ref: "e" } }),
      (ctx) => plan(0.95, { do: "connect", from: { id: ctx.board[1]!.id }, to: { id: ctx.board[0]!.id }, label: "again" }),
      plan(0.95, draw(big)),
      (ctx) => plan(0.95, { do: "add_to", target: { id: ctx.board.find((b) => b.title === "Pipeline")!.id }, nodes: nodes(3, 7), edges: [{ from: "k8", to: "k9" }] }),
      ...Array.from({ length: 18 }, () => plan(0.95, draw({ kind: "note", style: "text", text: `note ${Math.random().toString(36).slice(2, 7)}` }))),
      (ctx) => { sent.push(ctx); return plan(0); },
    ]);
    await startListening(page);
    await say(page, "The cell makes energy.");
    await expect.poll(() => aiShapes(page)).toHaveLength(3);
    await say(page, "Energy goes back to the cell.");
    await expect(page.getByTestId("activity")).toContainText("Already on the board");
    expect(await aiShapes(page)).toHaveLength(3);
    await say(page, "The pipeline has seven steps.");
    await expect.poll(() => aiShapes(page)).toHaveLength(4);
    await say(page, "Then three more steps.");
    await expect.poll(() => aiShapes(page)).toHaveLength(6); // grown to 8, a new diagram of 2, and the link between
    const titles = (await boxes(page)).map((b) => b.title);
    expect(titles).toContain("step 8, step 9");
    const pipe = (await metas(page)).find((x) => x.title === "Pipeline")!;
    expect((pipe.parts as unknown[]).length).toBe(8);
    for (let i = 0; i < 18; i++) await say(page, `Note number ${i}.`);
    await expect.poll(() => aiShapes(page)).toHaveLength(24);
    await say(page, "So that is everything.");
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]!.board).toHaveLength(20);
    expect(sent[0]!.older!.length).toBe(4);
    expect(sent[0]!.older![0]).toEqual({ id: expect.any(String), kind: "diagram", title: "Cell" });
    expect(sent[0]!.board[0]).not.toHaveProperty("box");
  });
});

test.describe("corrections", () => {
  test("one red line beside the drawing it corrects: wrong words struck through, the fact after; 'leave it' takes it back without the model; Z brings it back", async ({ page }) => {
    await fakeDeepgram(page);
    let calls = 0;
    await mockRoutes(page, [
      plan(0.95, draw({ kind: "formula", tex: "F = \\frac{m}{a}", variables: [], title: "Newton's second law" })),
      (ctx) => { calls++; return plan(0.95, { do: "draw", item: { kind: "correction", wrong: "mass over acceleration", right: "F = m a" }, at: { relation: "right_of", of: { id: ctx.board[0]!.id } } }); },
    ]);
    await startListening(page);
    await say(page, "Newton's second law says force is mass over acceleration.");
    await expect.poll(() => aiShapes(page)).toHaveLength(1);
    await say(page, "So force is mass over acceleration.");
    await expect.poll(() => aiShapes(page)).toHaveLength(2);
    const [f, c] = await boxes(page);
    expect(c!.x).toBeGreaterThan(f!.x + f!.w); // right of the formula
    expect(c!.svg).toContain("#D93D42"); // red pen
    expect(c!.svg).toContain('aria-label="mass over acceleration corrected to F = m a"');
    expect(c!.svg).not.toContain("data-boil");
    await page.screenshot({ path: "test-results/copresenter-correction.png" });
    // Within 20 s of it appearing (a loaded test machine can be slow: say it right away).
    await say(page, "No, leave it.");
    await expect(page.getByTestId("activity")).toContainText("Took the correction back");
    await expect.poll(() => aiShapes(page)).toHaveLength(1);
    expect(calls).toBe(1); // "leave it" never went to the model
    await page.locator("body").click({ position: { x: 5, y: 400 } });
    await page.keyboard.press("z");
    await expect.poll(() => aiShapes(page)).toHaveLength(2);
  });
});

const NAMES = ["Sun", "Ocean", "Vapour", "Clouds", "Wind", "Mountains", "Rainfall", "Rivers", "Lakes", "Groundwater", "Plants", "Seasons"];
const outline = (n: number) => NAMES.slice(0, n).map((title, i) => ({ id: `r${i + 1}`, title, from: "plan", state: "todo" }));
/** A roadmap waiting for the board, as setup leaves it for this talk (a tab with no ?s= keeps its own talk id). */
const seed = (page: Page, items: unknown[], more: object = {}) => page.addInitScript(([it, m]) => {
  if (!sessionStorage.getItem("seeded")) {
    sessionStorage.setItem("chalkify:talk", "board-test");
    sessionStorage.setItem("chalkify:roadmap:board-test", JSON.stringify({ title: "The water cycle", items: it, ...(m as object) }));
    sessionStorage.setItem("seeded", "1");
  }
}, [items, more] as const);

test.describe("roadmap panel", () => {
  test("covered in their own words: the row turns ink with a check, the newest is now with the accent bar; Z undoes the cover; the model gets the ROADMAP", async ({ page }) => {
    await fakeDeepgram(page);
    await seed(page, [{ id: "r1", title: "Evaporation", from: "plan", state: "todo" }, { id: "r2", title: "Condensation", from: "plan", state: "todo" }, { id: "r3", title: "Rain", from: "plan", state: "todo" }]);
    const sent: Ctx[] = [];
    await mockRoutes(page, [
      (ctx) => { sent.push(ctx); return { ...plan(0.9, draw({ kind: "doodle", doodle: "water-cycle", title: "Water rising" })), covers: ["r1"] }; },
      (ctx) => { sent.push(ctx); return { ...plan(0.9, draw({ kind: "note", style: "text", text: "droplets" })), covers: ["r2"] }; },
    ]);
    await startListening(page);
    const panel = page.getByTestId("side-panel");
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("heading")).toHaveText("The water cycle");
    await expect(page.getByRole("listitem", { name: "To do: Evaporation" })).toBeVisible();
    await say(page, "The sun warms the sea and the water rises as vapour.");
    await expect(page.getByRole("listitem", { name: "Now: Evaporation" })).toHaveAttribute("aria-current", "step");
    expect(sent[0]!.roadmap).toEqual([{ id: "r1", title: "Evaporation", state: "todo" }, { id: "r2", title: "Condensation", state: "todo" }, { id: "r3", title: "Rain", state: "todo" }]);
    await say(page, "High up it cools into droplets.");
    await expect(page.getByRole("listitem", { name: "Covered: Evaporation" })).toBeVisible();
    await expect(page.getByRole("listitem", { name: "Now: Condensation" })).toBeVisible();
    await expect(page.getByTestId("roadmap-live")).toHaveText(/Now: (Evaporation|Condensation)/, { timeout: 12_000 });
    await page.screenshot({ path: "test-results/copresenter-roadmap.png" });
    await page.locator("body").click({ position: { x: 5, y: 400 } });
    await page.keyboard.press("z");
    await expect(page.getByRole("listitem", { name: "Now: Evaporation" })).toBeVisible();
    await expect(page.getByRole("listitem", { name: "To do: Condensation" })).toBeVisible();
  });

  test("12 planned and 4 added fit at 1280 x 768 with no scroll; over 8 rows the covered ones fold into one line", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 768 });
    await fakeDeepgram(page);
    const items = [...outline(12), ...["Clouds", "Snow", "Hail", "Fog"].map((t, i) => ({ id: `r${13 + i}`, title: t, from: "added", state: "todo" }))];
    await seed(page, items, { plannedMin: 15 });
    await mockRoutes(page, [{ ...plan(0.9, draw({ kind: "note", style: "text", text: "a" })), covers: ["r1", "r2", "r3"] }]);
    await startListening(page);
    const panel = page.getByTestId("side-panel");
    const fits = () => panel.evaluate((el) => el.scrollHeight <= el.clientHeight && el.getBoundingClientRect().bottom <= window.innerHeight);
    expect(await fits()).toBe(true);
    await expect(panel.getByText("Added", { exact: true })).toBeVisible();
    await say(page, "First the first three.");
    await expect(page.getByTestId("roadmap-folded")).toHaveText("2 covered");
    await expect(page.getByRole("listitem", { name: "Now: Vapour" })).toBeVisible();
    expect(await fits()).toBe(true);
    await expect(panel.getByText(/^0 of 15 min$/)).toBeVisible();
    await page.screenshot({ path: "test-results/copresenter-roadmap-768.png" });
  });

  test("collapse and expand, remembered after a reload; keyboard only; axe finds nothing on it; reduced motion turns the fade off", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await fakeDeepgram(page);
    await seed(page, outline(3));
    await mockRoutes(page, []);
    await startListening(page);
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    const axe = await new AxeBuilder({ page }).include("[data-testid=side-panel]").analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    const transition = await page.getByRole("listitem", { name: "To do: Sun" }).locator("span").nth(1).evaluate((el) => getComputedStyle(el).transitionDuration);
    expect(transition).toBe("0s");
    // Keyboard: focus the hide button, Enter collapses to the edge tab, Enter on it opens again.
    await page.getByTestId("panel-hide").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("side-panel")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Show the roadmap" })).toHaveAttribute("aria-expanded", "false");
    await page.reload();
    await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
    await expect(page.getByTestId("panel-tab")).toBeVisible(); // remembered
    await page.getByTestId("panel-tab").focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("side-panel")).toBeVisible();
    await page.reload();
    await expect(page.getByTestId("side-panel")).toBeVisible();
  });

  test("empty with no setup; hidden in ?clean and in a demo", async ({ page }) => {
    await fakeDeepgram(page);
    await mockRoutes(page, []);
    await startListening(page);
    await expect(page.getByTestId("roadmap-empty")).toBeVisible();
    await page.goto("/board?clean");
    await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
    await expect(page.getByTestId("side-panel")).toHaveCount(0);
    await expect(page.getByTestId("panel-tab")).toHaveCount(0);
    await page.route("**/api/demo/pack**", (r) => r.fulfill({ status: 404, json: { error: "not_found", problems: ["no such pack"] } }));
    await page.goto("/board?pack=nope");
    await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
    await expect(page.getByTestId("side-panel")).toHaveCount(0);
  });

  test("phone width: starts as the edge tab, opens over the board, and the page never scrolls sideways", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 740 });
    await fakeDeepgram(page);
    await seed(page, outline(4));
    await mockRoutes(page, []);
    await page.goto("/board");
    await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
    await expect(page.getByTestId("panel-tab")).toBeVisible();
    await page.getByTestId("panel-tab").click();
    await expect(page.getByTestId("side-panel")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.screenshot({ path: "test-results/copresenter-roadmap-phone.png" });
  });
});

/** The recording kept in this browser: its header and every chunk (events, and the audio size). */
const recording = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((ok, fail) => { const r = indexedDB.open("chalkify-playback", 1); r.onsuccess = () => ok(r.result); r.onerror = () => fail(r.error); });
    const all = <T,>(store: string) => new Promise<T[]>((ok) => { const r = db.transaction(store).objectStore(store).getAll(); r.onsuccess = () => ok(r.result as T[]); });
    const heads = await all<{ talk: string; segs: { seg: number; at: number; mime?: string }[]; durationMs: number }>("headers");
    const chunks = await all<{ seg: number; seq: number; events: { t: number; k: string; [x: string]: unknown }[]; audio?: Blob | ArrayBuffer }>("chunks");
    db.close();
    return { heads, chunks: chunks.map((c) => ({ seg: c.seg, seq: c.seq, events: c.events, audio: c.audio instanceof Blob ? c.audio.size : c.audio?.byteLength ?? 0 })) };
  });

test.describe("playback recording", () => {
  test("records the voice and the board from the moment the mic starts; a reload mid-talk keeps it and carries on", async ({ page }) => {
    await fakeDeepgram(page);
    await mockRoutes(page, [plan(0.95, draw({ kind: "note", style: "heading", text: "Forces" })), plan(0.95, draw({ kind: "note", style: "text", text: "push or pull" }))]);
    await startListening(page);
    await say(page, "Today we learn about forces.");
    await expect.poll(() => aiShapes(page)).toHaveLength(1);
    await page.evaluate(() => (window as unknown as { __chalkEditor: { zoomIn(): void } }).__chalkEditor.zoomIn());
    await page.waitForTimeout(5600); // one 5 s chunk
    const r = await recording(page);
    expect(r.heads).toHaveLength(1);
    expect(r.heads[0]!.segs[0]).toMatchObject({ seg: 0, at: 0, mime: "audio/webm;codecs=opus" });
    const events = r.chunks.flatMap((c) => c.events);
    expect(events[0]!.k).toBe("snapshot");
    expect(events.some((e) => e.k === "line" && e.text === "Today we learn about forces.")).toBe(true);
    expect(events.some((e) => e.k === "store" && (e.added as { meta?: { title?: string } }[]).some((x) => x.meta?.title === "Forces"))).toBe(true);
    expect(events.some((e) => e.k === "camera")).toBe(true);
    expect(r.chunks[0]!.audio).toBeGreaterThan(0); // the fake mic's sound
    for (let i = 1; i < events.length; i++) expect(events[i]!.t).toBeGreaterThanOrEqual(events[i - 1]!.t);
    // The page reloads mid-talk: what was recorded is kept, and the next mic start is a new segment of the same recording.
    await page.reload();
    await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
    await page.getByTestId("mic-toggle").click();
    await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "listening");
    await expect.poll(async () => (await recording(page)).heads[0]!.segs.length).toBe(2);
    const after = await recording(page);
    expect(after.heads).toHaveLength(1);
    expect(after.chunks.filter((c) => c.seg === 0).length).toBeGreaterThanOrEqual(1);
    // Stopping the mic writes what is left at once.
    await page.getByTestId("mic-toggle").click();
    await expect.poll(async () => (await recording(page)).chunks.some((c) => c.seg === 1)).toBe(true);
  });

  test("no room to record: says so once and the board keeps drawing", async ({ page }) => {
    await page.addInitScript(() => { Object.defineProperty(navigator, "storage", { value: { estimate: async () => ({ quota: 10_000_000, usage: 9_000_000 }) } }); });
    await fakeDeepgram(page);
    await mockRoutes(page, [plan(0.95, draw({ kind: "note", style: "heading", text: "Forces" }))]);
    await startListening(page);
    await expect(page.getByTestId("mic-pill")).toContainText("out of space");
    await say(page, "Today we learn about forces.");
    await expect.poll(() => aiShapes(page)).toHaveLength(1);
    expect((await recording(page)).heads).toHaveLength(0);
  });
});

test.describe("frameAt matches the live board", () => {
  test("pulse, shake and spin on a real drawing, paused at sampled times, are exactly frameAt's transforms", async ({ page }) => {
    await fakeDeepgram(page);
    const note = { kind: "note", style: "text", text: "Force" };
    await mockRoutes(page, [plan(0.95, draw(note)), ...(["pulse", "shake", "spin"] as const).map((m) => (ctx: Ctx) => plan(0.95, { do: "animate", target: { id: ctx.board[0]!.id }, motion: m }))]);
    await startListening(page);
    await say(page, "Force.");
    await expect.poll(() => aiShapes(page)).toHaveLength(1);
    const id = (await boxes(page))[0]!.id;
    const { moveAt } = await import("../../src/canvas/animation/frameAt");
    for (const [i, m] of (["pulse", "shake", "spin"] as const).entries()) {
      await say(page, `Motion ${i}.`);
      // The move is a Web Animation on the drawing's body: hold it at each sampled time and read what is on screen.
      const got = await page.waitForFunction(({ id, times }) => {
        const el = document.querySelector(`[data-shape-id="${CSS.escape(id)}"] .tl-html-container > *`) as HTMLElement | null;
        const a = el?.getAnimations().find((x) => (x.effect as KeyframeEffect).getKeyframes().some((k) => k.transform));
        if (!a) return null;
        a.pause();
        return times.map((t) => { a.currentTime = t; return getComputedStyle(el!).transform; });
      }, { id, times: [0, 150, 320, 450, 650] });
      const live = (await got.jsonValue()) as string[];
      const want = await page.evaluate((ts) => ts.map((t) => { const d = document.createElement("div"); d.style.transform = t ?? "none"; document.body.append(d); const c = getComputedStyle(d).transform; d.remove(); return c; }), [0, 150, 320, 450, 650].map((t) => moveAt(m, t)));
      // Each matrix number equal to a millionth (Firefox reads back 0.00000104 where Chrome reads 0).
      const nums = (xs: string[]) => xs.map((x) => (x.match(/-?[\d.e-]+/g) ?? []).map(Number));
      const [a, b] = [nums(live), nums(want)];
      expect(a.map((r) => r.length), m).toEqual(b.map((r) => r.length));
      a.forEach((r, i) => r.forEach((v, j) => expect(Math.abs(v - b[i]![j]!), `${m} at ${i}`).toBeLessThan(1e-5)));
      await page.evaluate((id) => document.querySelector(`[data-shape-id="${CSS.escape(id)}"] .tl-html-container > *`)!.getAnimations().forEach((a) => a.cancel()), id);
    }
  });
});
