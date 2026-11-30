// Deterministic end-to-end: real page, real tldraw, real shapes. Deepgram is a fake socket we script,
// and the two API routes are answered by the test. No network, no keys.
import { expect, test } from "./fixtures";
import { aiShapes, apart, block, blockItem, boxes, draw, fakeDeepgram, heading, inside, mockRoutes, pipeline, plan, say, startListening, warm, type Ctx } from "./harness";

// A fake mic device for every test (the blocked-mic test overrides getUserMedia itself).

test.describe("with a working mic", () => {

  test("a clear sentence draws at once; an unsure one leaves the board alone and says so; Tab only moves focus; Z undoes", async ({ page }) => {
    await fakeDeepgram(page);
    await mockRoutes(page, [heading("Forces"), heading("Inertia", 0.4)]);
    await startListening(page);

    await say(page, "Today we will learn forces.");
    await expect.poll(() => aiShapes(page)).toEqual(["chalk-hand"]);
    await expect(page.getByTestId("activity")).toContainText("Drew Forces");

    await say(page, "Maybe inertia.");
    await expect(page.getByTestId("activity")).toContainText("Not sure what you meant");
    expect(await aiShapes(page)).toHaveLength(1);
    await page.keyboard.press("Tab"); // no preview to accept: Tab is the browser's own focus key again
    await page.waitForTimeout(300);
    expect(await aiShapes(page)).toHaveLength(1);
    await expect(page.getByTestId("preview")).toHaveCount(0);

    await page.locator("body").click({ position: { x: 5, y: 400 } });
    await page.keyboard.press("z");
    await expect.poll(() => aiShapes(page)).toHaveLength(0);
    await expect(page.getByTestId("mic-status")).toHaveText("Undone");
  });

  test("while the AI thinks, a pen mark shows where the drawing will go, then it gives way to the drawing", async ({ page }) => {
    await fakeDeepgram(page);
    let release: () => void = () => undefined;
    await page.route("**/api/asr/token", (r) => r.fulfill({ json: { token: "t", expiresIn: 30 } }));
    await page.route("**/api/board/decide", async (r) => {
      await new Promise<void>((res) => (release = res));
      await r.fulfill({ json: { plan: heading("Forces"), ms: 5 } });
    });
    await startListening(page);
    await page.evaluate(() => (window as unknown as { __dg: { say(t: string): void } }).__dg.say("Today, forces."));
    await expect(page.getByTestId("thinking-mark")).toBeVisible();
    release();
    await expect(page.getByTestId("thinking-mark")).toHaveCount(0);
    await expect.poll(() => aiShapes(page)).toEqual(["chalk-hand"]);
  });

  test("Z typed into a text box does not undo", async ({ page }) => {
    await fakeDeepgram(page);
    await mockRoutes(page, [heading("Forces")]);
    await startListening(page);
    await page.evaluate(() => (window as unknown as { __dg: { say(t: string): void } }).__dg.say("Today, forces."));
    await expect.poll(() => aiShapes(page)).toHaveLength(1);
    await page.evaluate(() => {
      const i = document.createElement("input");
      i.id = "probe";
      document.body.appendChild(i);
      i.focus();
    });
    await page.keyboard.press("z");
    expect(await aiShapes(page)).toHaveLength(1);
    await expect(page.locator("#probe")).toHaveValue("z");
  });

  test("spoken orders: erase the board and undo it without the model; highlight a diagram part the model names", async ({ page }) => {
    await fakeDeepgram(page);
    const tree = plan(0.95, draw({ kind: "diagram", title: "Tree", nodes: [{ id: "root", label: "Root" }, { id: "kid", label: "Child" }], edges: [{ from: "root", to: "kid" }] }));
    let calls = 0;
    await page.route("**/api/asr/token", (r) => r.fulfill({ json: { token: "t", expiresIn: 30 } }));
    await page.route("**/api/board/decide", (r) => {
      if (warm(r)) return r.fulfill({ json: { plan: plan(0), ms: 5 } }); // the mic's warm-up, not a line
      calls++;
      const ctx = r.request().postDataJSON() as { board: { id: string; parts?: { id: string }[] }[] };
      const answer = ctx.board.length ? plan(0.95, { do: "animate", motion: "point", target: { id: ctx.board[0]!.id, part: ctx.board[0]!.parts![0]!.id } }) : tree;
      return r.fulfill({ json: { plan: answer, ms: 5 } });
    });
    await startListening(page);
    const say = (t: string) => page.evaluate((x) => (window as unknown as { __dg: { say(t: string): void } }).__dg.say(x), t);
    const rings = () => page.evaluate(() => (window as unknown as { __chalkEditor: { getCurrentPageShapes(): { meta: Record<string, unknown> }[] } }).__chalkEditor.getCurrentPageShapes().filter((s) => s.meta.origin === "highlight").length);

    await say("A tree has a root and children.");
    await expect.poll(() => aiShapes(page)).toEqual(["chalk-freeform"]);
    await say("Erase the board.");
    await expect.poll(() => aiShapes(page)).toEqual([]);
    await expect(page.getByTestId("mic-status")).toContainText("Board cleared");
    await say("Undo.");
    await expect.poll(() => aiShapes(page)).toEqual(["chalk-freeform"]);
    expect(calls).toBe(1); // both orders ran in the browser

    await say("Now point out the root in that diagram.");
    await expect.poll(rings).toBe(1);
    expect(await aiShapes(page)).toEqual(["chalk-freeform"]); // the ring is not a lesson drawing
    await say("And the root again.");
    await page.waitForTimeout(300);
    expect(await rings()).toBe(1); // a new ring replaces the old one (it is locked, so this needs the lock bypass)
    await expect.poll(rings, { timeout: 9000 }).toBe(0); // and it goes away by itself
  });

  test("pointing at a part of a library component rings that part, not the whole drawing", async ({ page }) => {
    await fakeDeepgram(page);
    const tree = plan(0.95, draw({ kind: "component", component: "cmp_binary_tree", version: "1.0.0", params: {}, title: "BST" }));
    await page.route("**/api/asr/token", (r) => r.fulfill({ json: { token: "t", expiresIn: 30 } }));
    await page.route("**/api/board/decide", (r) => {
      const ctx = r.request().postDataJSON() as { board: { id: string; parts?: { id: string }[] }[] };
      const b = ctx.board[0];
      const answer = b ? plan(0.95, { do: "animate", motion: "point", target: { id: b.id, part: b.parts!.find((p) => p.id === "root")!.id } }) : tree;
      return r.fulfill({ json: { plan: answer, ms: 5 } });
    });
    await startListening(page);
    const say = (t: string) => page.evaluate((x) => (window as unknown as { __dg: { say(t: string): void } }).__dg.say(x), t);
    await say("Here is a binary search tree.");
    await expect.poll(() => aiShapes(page)).toEqual(["chalk-component"]);
    await page.waitForTimeout(3000); // drawn on and boiling: variants swap while we measure
    for (let i = 0; i < 3; i++) {
      await say(`Point out that node ${i}.`);
      const sizes = await page.waitForFunction(() => {
        const ed = (window as unknown as { __chalkEditor: { getCurrentPageShapes(): { type: string; meta: Record<string, unknown>; props: { w: number; h: number } }[] } }).__chalkEditor;
        const all = ed.getCurrentPageShapes();
        const ring = all.find((s) => s.meta.origin === "highlight"), tree = all.find((s) => s.meta.origin === "ai");
        return ring && tree ? [ring.props.w, tree.props.w] : null;
      }).then((h) => h.jsonValue() as Promise<number[]>);
      expect(sizes[0]).toBeLessThan(sizes[1]! / 2);
      await page.waitForTimeout(150);
    }
  });

  test("drawings animate in once, the camera frames them, and a reload keeps the board without replaying", async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __drawIns: number };
      w.__drawIns = 0;
      const orig = Element.prototype.animate;
      Element.prototype.animate = function (k, o) {
        if (o && typeof o === "object" && String(o.easing).startsWith("steps(")) w.__drawIns++; // the stop-motion draw-on
        return orig.call(this, k, o);
      };
    });
    await fakeDeepgram(page);
    await mockRoutes(page, [heading("Forces"), block]);
    await startListening(page);
    const cam0 = await page.evaluate(() => (window as unknown as { __chalkEditor: { getCamera(): unknown } }).__chalkEditor.getCamera());
    await page.evaluate(() => (window as unknown as { __dg: { say(t: string): void } }).__dg.say("Today, forces."));
    await page.waitForTimeout(1200); // past the camera's 1 s mount settle window
    await page.evaluate(() => (window as unknown as { __dg: { say(t: string): void } }).__dg.say("Picture a block on an incline."));
    await expect.poll(() => aiShapes(page)).toEqual(["chalk-hand", "chalk-component"]);
    await expect.poll(() => page.evaluate(() => (window as unknown as { __drawIns: number }).__drawIns)).toBeGreaterThan(0);
    await expect.poll(() => page.evaluate(() => (window as unknown as { __chalkEditor: { getCamera(): unknown } }).__chalkEditor.getCamera())).not.toEqual(cam0);

    await page.waitForTimeout(2000); // the board persists, and these drawings are now older than the draw-in window
    await page.reload();
    await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
    await expect.poll(() => aiShapes(page)).toEqual(["chalk-hand", "chalk-component"]);
    await page.waitForTimeout(500);
    expect(await page.evaluate(() => (window as unknown as { __drawIns: number }).__drawIns)).toBe(0); // no replay
    await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "off"); // mic never auto-starts
  });

  test("a new drawing draws on in 10 fps steps, then boils; reduced motion and the off switch stop the boil", async ({ page }) => {
    await fakeDeepgram(page);
    await mockRoutes(page, [block]);
    await startListening(page);
    const svg = page.locator('[data-shape-type="chalk-component"] svg[role=img]');
    await page.evaluate(() => (window as unknown as { __dg: { say(t: string): void } }).__dg.say("Picture a block on an incline."));
    await expect(svg).toHaveAttribute("data-drawing", "");
    // Stepped: every draw-on animation starts and lasts whole 100 ms frames with steps() timing, 2.5 s at most.
    const timing = await svg.evaluate((el) => el.getAnimations({ subtree: true }).map((a) => (a.effect as KeyframeEffect).getTiming()));
    expect(timing.length).toBeGreaterThan(10);
    for (const t of timing) {
      expect(Number(t.delay) % 100).toBe(0);
      expect(Number(t.duration) % 100).toBe(0);
      expect(String(t.easing)).toMatch(/^steps\(/);
      expect(Number(t.delay) + Number(t.duration)).toBeLessThanOrEqual(2500);
    }
    // The pen moves forward: more ink pieces are on screen later; only variant 0 shows while drawing.
    const shown = () => svg.evaluate((el) => [...el.querySelectorAll('[data-boil-variant="0"] [data-stroke] > path')].filter((p) => getComputedStyle(p).opacity === "1").length);
    const visibleVariants = () => svg.evaluate((el) => [...el.querySelectorAll("[data-boil-variant]")].filter((g) => getComputedStyle(g).display !== "none" && getComputedStyle(g).visibility !== "hidden").map((g) => g.getAttribute("data-boil-variant")).join(""));
    const early = await shown();
    expect(await visibleVariants()).toBe("0");
    await page.waitForTimeout(500);
    expect(await shown()).toBeGreaterThan(early);
    // Then the boil: exactly one variant visible at a time, changing between frames.
    await expect(svg).not.toHaveAttribute("data-drawing", "", { timeout: 4000 });
    const seen = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const v = await visibleVariants();
      expect(v).toMatch(/^[012]$/);
      seen.add(v);
      await page.waitForTimeout(i % 2 ? 50 : 100); // lands on frame boundaries too
    }
    expect(seen.size).toBeGreaterThan(1);
    // Culled off screen and back: nothing replays or stays hidden.
    await page.evaluate(() => {
      const ed = (window as unknown as { __chalkEditor: { setCamera(c: object): void; getCamera(): { x: number; y: number; z: number } } }).__chalkEditor;
      const c = ed.getCamera();
      ed.setCamera({ ...c, x: c.x + 20000 });
    });
    await expect(page.locator('[data-shape-type="chalk-component"]')).toBeHidden();
    await page.evaluate(() => {
      const ed = (window as unknown as { __chalkEditor: { setCamera(c: object): void; getCamera(): { x: number; y: number; z: number } } }).__chalkEditor;
      const c = ed.getCamera();
      ed.setCamera({ ...c, x: c.x - 20000 });
    });
    await expect(svg).toBeVisible();
    expect(await svg.getAttribute("data-drawing")).toBeNull();
    expect(await svg.evaluate((el) => el.getAnimations({ subtree: true }).filter((a) => !(a as CSSAnimation).animationName).length)).toBe(0);
    expect(await shown()).toBe(await svg.evaluate((el) => el.querySelectorAll('[data-boil-variant="0"] [data-stroke] > path').length));
    // Zoomed far out (drawings too small to see the wobble): no boil.
    const zoom = (z: number) => page.evaluate((z) => {
      const ed = (window as unknown as { __chalkEditor: { setCamera(c: object): void; getCamera(): object } }).__chalkEditor;
      ed.setCamera({ ...ed.getCamera(), z });
    }, z);
    await zoom(0.1);
    for (let i = 0; i < 4; i++) { expect(await visibleVariants()).toBe("0"); await page.waitForTimeout(70); }
    await zoom(1);
    const back = new Set<string>();
    for (let i = 0; i < 8; i++) { back.add(await visibleVariants()); await page.waitForTimeout(70); }
    expect(back.size).toBeGreaterThan(1); // boils again once close enough
    // Off switch and reduced motion: variant 0 only, steady.
    await page.evaluate(() => document.documentElement.classList.add("chalk-boil-off"));
    for (let i = 0; i < 4; i++) { expect(await visibleVariants()).toBe("0"); await page.waitForTimeout(70); }
    await page.evaluate(() => document.documentElement.classList.remove("chalk-boil-off"));
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (let i = 0; i < 4; i++) { expect(await visibleVariants()).toBe("0"); await page.waitForTimeout(70); }
  });

  test("a topic announcement draws the heading and a picture diagram: icons and arrows, no boxes", async ({ page }) => {
    // The answer Gemini gave for this sentence in the decision eval (2026-11-25).
    const plassey = plan(0.9, draw({ kind: "note", style: "heading", text: "The Battle of Plassey" }), draw({ kind: "diagram", title: "Forces at Plassey", nodes: [{ id: "b", label: "British", icon: "soldier", color: "red" }, { id: "n", label: "Nawab Siraj", icon: "crown", color: "purple" }, { id: "f", label: "Battle", icon: "swords" }], edges: [{ from: "b", to: "f" }, { from: "n", to: "f" }] }));
    await fakeDeepgram(page);
    await mockRoutes(page, [plassey]);
    await startListening(page);
    await page.evaluate(() => (window as unknown as { __dg: { say(t: string): void } }).__dg.say("Today we will talk about the Battle of Plassey."));
    await expect.poll(() => aiShapes(page)).toEqual(["chalk-hand", "chalk-freeform"]);
    const svg = await page.evaluate(() => {
      const ed = (window as unknown as { __chalkEditor: { getCurrentPageShapes(): { type: string; props: { svg?: string } }[] } }).__chalkEditor;
      return ed.getCurrentPageShapes().find((s) => s.type === "chalk-freeform")!.props.svg!;
    });
    expect(svg).toContain("scale(0.96)"); // the icons
    expect(svg).toContain("Nawab Siraj");
    await page.waitForTimeout(2500); // let the draw-on finish
    await page.screenshot({ path: "test-results/picture-diagram-board.png" });
  });

  test("the AI's own sketch draws on the real board with its labels, and Z takes it back", async ({ page }) => {
    // A sketch as the server sends it (buildSketch output, src/library/sketch.ts): doodle data in JSON.
    const kite = { id: "sketch-kite", title: "Kite", tags: [], w: 250, h: 400, parts: [
      { id: "sail", label: "sail", draw: [["p", "M125 12 L238 150 L125 388 L12 150 Z", { f: "red", w: "bold" }]] },
      { id: "spar", label: "cross bar", draw: [["l", 12, 150, 238, 150]] },
    ] };
    await fakeDeepgram(page);
    await mockRoutes(page, [plan(0.9, draw({ kind: "sketch", title: "Kite", sketch: kite }))]);
    await startListening(page);
    await say(page, "A kite has a sail and a cross bar.");
    await expect.poll(() => aiShapes(page)).toEqual(["chalk-freeform"]);
    const svg = await page.evaluate(() => {
      const ed = (window as unknown as { __chalkEditor: { getCurrentPageShapes(): { type: string; props: { svg?: string } }[] } }).__chalkEditor;
      return ed.getCurrentPageShapes()[0]!.props.svg!;
    });
    expect(svg).toContain('data-part="sail"');
    expect(svg).toContain('data-label="spar"');
    expect(svg).toContain('aria-label="Kite"');
    await expect(page.getByText("Drew Kite")).toBeVisible();
    await page.waitForTimeout(2000); // let the draw-on finish
    await page.screenshot({ path: "test-results/sketch-board.png" });
    await page.locator("body").click({ position: { x: 5, y: 400 } });
    await page.keyboard.press("z");
    await expect.poll(() => aiShapes(page)).toEqual([]);
  });

  test("one sentence with a law and a setup: both drawn, and the camera frames both", async ({ page }) => {
    const two = plan(0.95, draw({ kind: "formula", tex: "F = m a", variables: [{ symbol: "F", meaning: "net force" }, { symbol: "m", meaning: "mass" }, { symbol: "a", meaning: "acceleration" }], title: "F = ma" }), draw(blockItem));
    await fakeDeepgram(page);
    await mockRoutes(page, [two]);
    await startListening(page);
    await page.waitForTimeout(1200); // past the camera's mount settle window
    await page.evaluate(() => (window as unknown as { __dg: { say(t: string): void } }).__dg.say("F equals m a. Picture a block on an incline."));
    await expect.poll(() => aiShapes(page)).toEqual(["chalk-formula", "chalk-component"]);
    await page.waitForTimeout(900); // camera glide is 600 ms
    const inView = await page.evaluate(() => {
      type S = { meta: Record<string, unknown> };
      const ed = (window as unknown as { __chalkEditor: { getCurrentPageShapes(): S[]; getViewportPageBounds(): { x: number; y: number; w: number; h: number }; getShapePageBounds(s: S): { x: number; y: number; w: number; h: number } } }).__chalkEditor;
      const v = ed.getViewportPageBounds();
      return ed.getCurrentPageShapes().filter((s) => s.meta.origin === "ai").map((s) => {
        const b = ed.getShapePageBounds(s);
        return b.x >= v.x - 1 && b.y >= v.y - 1 && b.x + b.w <= v.x + v.w + 1 && b.y + b.h <= v.y + v.h + 1;
      });
    });
    expect(inView).toEqual([true, true]);
  });

  test("a square inside a circle is one drawing on the real board: inside it, reported, one undo takes both", async ({ page }) => {
    await fakeDeepgram(page);
    await mockRoutes(page, [plan(0.95, draw({ kind: "shape", shape: "circle", title: "circle" }, { ref: "c" }), draw({ kind: "shape", shape: "square", title: "square" }, { at: { relation: "inside", of: { ref: "c" } } }))]);
    await startListening(page);
    await say(page, "Draw a square inside a circle.");
    await expect.poll(() => aiShapes(page)).toEqual(["chalk-freeform", "chalk-freeform"]);
    const [c, sq] = await boxes(page);
    expect(inside(sq!, c!)).toBe(true);
    expect(Math.abs(sq!.x + sq!.w / 2 - (c!.x + c!.w / 2))).toBeLessThan(1); // centred
    await expect(page.getByTestId("activity")).toContainText("Drew circle · Drew square");
    await page.waitForTimeout(2600);
    await page.screenshot({ path: "test-results/square-in-circle.png" });
    await page.keyboard.press("z");
    await expect.poll(() => aiShapes(page)).toEqual([]);
  });

  test("the square inside a circle can be recoloured and erased on its own; the circle stays; Z brings the square back", async ({ page }) => {
    await fakeDeepgram(page);
    const sq = (ctx: Ctx) => ctx.board.find((b) => b.title === "square inside circle")!.id;
    const tone = (title: string) => page.evaluate((t) => (window as unknown as { __chalkEditor: { getCurrentPageShapes(): { meta: Record<string, unknown> }[] } }).__chalkEditor.getCurrentPageShapes().find((s) => s.meta.title === t)?.meta.tone ?? null, title);
    await mockRoutes(page, [
      plan(0.95, draw({ kind: "shape", shape: "circle", title: "circle" }, { ref: "c" }), draw({ kind: "shape", shape: "square", title: "square" }, { at: { relation: "inside", of: { ref: "c" } } })),
      (ctx) => plan(0.95, { do: "change", target: { id: sq(ctx) }, color: "red" }),
      (ctx) => plan(0.95, { do: "erase", what: "it", target: { id: sq(ctx) } }),
    ]);
    await startListening(page);
    await say(page, "Draw a square inside a circle.");
    await expect.poll(() => aiShapes(page)).toHaveLength(2);
    const [c0] = await boxes(page);
    await say(page, "Make the square red.");
    await expect(page.getByTestId("activity")).toContainText("Recoloured square");
    expect(await tone("square")).toBe("red");
    expect(await tone("circle")).toBeNull();
    await say(page, "Erase the square.");
    await expect.poll(async () => (await boxes(page)).map((b) => b.title)).toEqual(["circle"]);
    expect((await boxes(page))[0]).toEqual(c0);
    await page.locator("body").click({ position: { x: 5, y: 400 } });
    await page.keyboard.press("z");
    await expect.poll(async () => (await boxes(page)).map((b) => b.title)).toEqual(["circle", "square"]);
    expect(await tone("square")).toBe("red");
  });

  test("growing a diagram draws in only the new parts; undo puts the old diagram back", async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __grow: { fresh: number; old: number } };
      w.__grow = { fresh: 0, old: 0 };
      const orig = Element.prototype.animate;
      Element.prototype.animate = function (k, o) {
        if (o && typeof o === "object" && String(o.easing).startsWith("steps(") && this.closest("[data-shape-type]")) {
          if (this.closest('[data-part="q"], [data-part="edge:b:q"]')) w.__grow.fresh++;
          else w.__grow.old++;
        }
        return orig.call(this, k, o);
      };
    });
    await fakeDeepgram(page);
    await mockRoutes(page, [plan(0.95, draw(pipeline)), (ctx) => plan(0.95, { do: "add_to", target: { id: ctx.board[0]!.id }, nodes: [{ id: "q", label: "Queue" }], edges: [{ from: "b", to: "q" }] })]);
    await startListening(page);
    await say(page, "The app calls the API.");
    await expect.poll(() => aiShapes(page)).toEqual(["chalk-freeform"]);
    await page.waitForTimeout(3000); // the first draw-on is over
    await page.evaluate(() => Object.assign((window as unknown as { __grow: object }).__grow, { fresh: 0, old: 0 }));
    const before = (await boxes(page))[0]!;
    await say(page, "The API puts jobs on a queue.");
    await expect.poll(async () => (await boxes(page))[0]!.svg).toContain("Queue");
    await expect(page.getByTestId("activity")).toContainText("Added to Pipeline");
    await expect.poll(() => page.evaluate(() => (window as unknown as { __grow: { fresh: number } }).__grow.fresh)).toBeGreaterThan(0);
    expect(await page.evaluate(() => (window as unknown as { __grow: { old: number } }).__grow.old)).toBe(0); // the old nodes stay still
    const after = (await boxes(page))[0]!;
    expect([after.x, after.y]).toEqual([before.x, before.y]); // grew in place
    await page.waitForTimeout(2600);
    await page.screenshot({ path: "test-results/diagram-grown.png" });
    await page.keyboard.press("z");
    await expect.poll(async () => (await boxes(page))[0]!.svg).not.toContain("Queue");
    expect(await aiShapes(page)).toHaveLength(1);
  });

  test("motion plays on the rendered drawing: a pulse moves the shape itself; flow runs a dot along the arrows, then clears", async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __moves: string[] };
      w.__moves = [];
      const orig = Element.prototype.animate;
      Element.prototype.animate = function (k, o) {
        if (Array.isArray(k) && k.some((f) => String((f as Keyframe).transform ?? "").includes("scale(1.12)")) && this.matches("[data-shape-id] .tl-html-container > *")) w.__moves.push("pulse");
        return orig.call(this, k, o);
      };
    });
    await fakeDeepgram(page);
    await mockRoutes(page, [plan(0.95, draw(pipeline)), (ctx) => plan(0.95, { do: "animate", motion: "pulse", target: { id: ctx.board[0]!.id } }), (ctx) => plan(0.95, { do: "animate", motion: "flow", target: { id: ctx.board[0]!.id } })]);
    await startListening(page);
    await say(page, "The app calls the API.");
    await expect.poll(() => aiShapes(page)).toEqual(["chalk-freeform"]);
    await page.waitForTimeout(2600);
    await say(page, "This is the important part.");
    await expect.poll(() => page.evaluate(() => (window as unknown as { __moves: string[] }).__moves)).toEqual(["pulse"]);
    await expect(page.getByTestId("activity")).toContainText("Pulsed Pipeline");
    const dots = () => page.evaluate(() => (window as unknown as { __chalkEditor: { getCurrentPageShapes(): { meta: Record<string, unknown> }[] } }).__chalkEditor.getCurrentPageShapes().filter((s) => s.meta.origin === "motion").length);
    await say(page, "Watch the request travel from the app to the API.");
    await expect.poll(dots).toBe(1);
    await expect(page.locator("animateMotion")).not.toHaveCount(0);
    expect(await aiShapes(page)).toHaveLength(1); // the dot is not a lesson drawing
    await expect.poll(dots, { timeout: 5000 }).toBe(0);
  });

  test("an arrow between two drawings follows a move and goes when one is erased; bigger really resizes; undo brings it back", async ({ page }) => {
    await fakeDeepgram(page);
    const find = (ctx: Ctx, t: string) => ctx.board.find((b) => b.title === t)!.id;
    await mockRoutes(page, [
      plan(0.95, draw({ kind: "note", style: "text", text: "Browser" }, { ref: "a" }), draw({ kind: "note", style: "text", text: "Server" }, { ref: "b" }), { do: "connect", from: { ref: "a" }, to: { ref: "b" }, label: "HTTPS" }),
      (ctx) => plan(0.95, { do: "change", target: { id: find(ctx, "Server") }, at: { relation: "right_of", of: { id: find(ctx, "Browser") } } }, { do: "change", target: { id: find(ctx, "Browser") }, size: "bigger" }),
      (ctx) => plan(0.95, { do: "change", target: { id: find(ctx, "Server") }, at: { relation: "right_of", of: { id: find(ctx, "Browser") } } }, { do: "change", target: { id: find(ctx, "Browser") }, size: "bigger" }),
      (ctx) => plan(0.95, { do: "erase", what: "it", target: { id: find(ctx, "Server") } }),
    ]);
    await startListening(page);
    await say(page, "The browser talks to the server over HTTPS.");
    await expect.poll(() => aiShapes(page)).toHaveLength(3);
    await expect(page.getByTestId("activity")).toContainText("Arrow Browser → Server");
    const start = await boxes(page);
    const [a0, , arrow0] = start;
    expect(arrow0!.svg).toContain("HTTPS");
    await say(page, "Put the server to the right of the browser, and make the browser bigger.");
    await expect(page.getByTestId("activity")).toContainText("Moved Server");
    const [a1, b1, arrow1] = await boxes(page);
    expect(a1!.w).toBeCloseTo(a0!.w * 1.5, 0); // tldraw resized the chalk shape
    expect(b1!.x).toBeGreaterThan(a1!.x); // to the right now
    expect(apart(a1!, b1!)).toBe(true);
    expect(arrow1).not.toEqual(arrow0); // re-routed to the new spot
    await page.waitForTimeout(1500);
    await page.screenshot({ path: "test-results/arrow-follows.png" });
    // Z takes back the move and the resize: all three drawings exactly where they were.
    await page.locator("body").click({ position: { x: 5, y: 400 } });
    await page.keyboard.press("z");
    await expect.poll(async () => (await boxes(page)).map(({ x, y, w, h }) => [x, y, w, h])).toEqual(start.map(({ x, y, w, h }) => [x, y, w, h]));
    await say(page, "Put the server to the right of the browser, and make the browser bigger.");
    await expect.poll(async () => (await boxes(page))[0]!.w).toBeGreaterThan(a0!.w);
    await say(page, "Remove the server.");
    await expect.poll(() => aiShapes(page)).toHaveLength(1); // the arrow went with it
    await page.keyboard.press("z");
    await expect.poll(() => aiShapes(page)).toHaveLength(3);
  });

  test("an arrow's label is never cut off: beside a steep arrow and above a level one", async ({ page }) => {
    await fakeDeepgram(page);
    await mockRoutes(page, [
      plan(0.95, draw({ kind: "note", style: "text", text: "Browser" }, { ref: "a" }), draw({ kind: "note", style: "text", text: "Server" }, { ref: "b" }), { do: "connect", from: { ref: "a" }, to: { ref: "b" }, label: "sends the request" }),
      plan(0.95, draw({ kind: "note", style: "text", text: "Phone" }, { ref: "p" }), draw({ kind: "note", style: "text", text: "Cache" }, { ref: "c", at: { relation: "right_of", of: { ref: "p" } } }), { do: "connect", from: { ref: "p" }, to: { ref: "c" }, label: "asks the cache first" }),
    ]);
    await startListening(page);
    await say(page, "The browser sends the request to the server.");
    await expect.poll(() => aiShapes(page)).toHaveLength(3);
    await say(page, "The phone asks the cache first.");
    await expect.poll(() => aiShapes(page)).toHaveLength(6);
    await page.evaluate(() => { (window as unknown as { __chalkEditor: { zoomToFit(): void } }).__chalkEditor.zoomToFit(); });
    await page.waitForTimeout(3000); // past the draw-in
    await page.screenshot({ path: "test-results/arrow-labels.png" });
    // Each label's ink must sit inside the arrow's own box: anything past it is clipped off the board.
    const spill = await page.evaluate(() =>
      [...document.querySelectorAll("[data-label]")].filter((g) => g.closest("[data-shape-id]")).map((g) => {
        const box = g.closest("[data-shape-id]")!.querySelector(".tl-html-container > *")!.getBoundingClientRect(), r = g.getBoundingClientRect();
        return { label: g.getAttribute("data-label"), shown: r.width > 0, over: Math.max(box.left - r.left, r.right - box.right, box.top - r.top, r.bottom - box.bottom) };
      }).filter((x) => x.shown && x.label && /request|cache/.test(x.label)), // hidden boil variants measure 0 x 0
    );
    expect(spill.length).toBeGreaterThanOrEqual(2);
    for (const s of spill) expect(s.over, s.label!).toBeLessThanOrEqual(1);
  });

  test("wide words under a shape and on diagram nodes are never cut off or spill onto the next node", async ({ page }) => {
    await fakeDeepgram(page);
    await mockRoutes(page, [plan(0.95,
      draw({ kind: "shape", shape: "circle", title: "WWW MMM GATEWAY", label: "WWW MMM GATEWAY" }),
      draw({ kind: "diagram", title: "Edge", nodes: [{ id: "a", label: "WWW MMMM" }, { id: "b", label: "API GATEWAY", icon: "computer" }, { id: "c", label: "MMMM WWW" }], edges: [{ from: "a", to: "b" }, { from: "b", to: "c" }] }),
    )]);
    await startListening(page);
    await say(page, "The gateway sits at the edge.");
    await expect.poll(() => aiShapes(page)).toHaveLength(2);
    await page.waitForTimeout(3000); // past the draw-in
    await page.screenshot({ path: "test-results/wide-labels.png" });
    const labels = await page.evaluate(() =>
      // Only what shows: a boil variant not on screen is display:none (Chrome) or visibility:hidden (Firefox).
      [...document.querySelectorAll("[data-shape-id] [data-label]")].filter((g) => getComputedStyle(g).visibility !== "hidden").map((g) => {
        const r = g.getBoundingClientRect(), box = g.closest("[data-shape-id]")!.querySelector(".tl-html-container > *")!.getBoundingClientRect();
        return { label: g.getAttribute("data-label")!, x: r.left, w: r.width, y: r.top, h: r.height, over: Math.max(box.left - r.left, r.right - box.right) };
      }).filter((x) => x.w > 0 && /W|M|API/.test(x.label)),
    );
    expect(labels.length).toBeGreaterThanOrEqual(4);
    for (const l of labels) expect(l.over, l.label).toBeLessThanOrEqual(1);
    // Diagram node labels never run into each other.
    const nodes = labels.filter((l) => l.label !== "WWW MMM GATEWAY");
    for (const a of nodes) for (const b of nodes) if (a !== b) expect(a.x + a.w <= b.x + 1 || b.x + b.w <= a.x + 1 || a.y + a.h <= b.y + 1 || b.y + b.h <= a.y + 1, `${a.label} / ${b.label}`).toBe(true);
  });

  test("dragging drawings by hand: the arrow follows, the square inside the circle comes along; Z keeps them where they were dropped", async ({ page }) => {
    await fakeDeepgram(page);
    await mockRoutes(page, [
      plan(0.95, draw({ kind: "shape", shape: "circle", title: "circle" }, { ref: "c" }), draw({ kind: "shape", shape: "square", title: "square" }, { at: { relation: "inside", of: { ref: "c" } } }), draw({ kind: "note", style: "text", text: "Server" }, { ref: "s" }), { do: "connect", from: { ref: "c" }, to: { ref: "s" }, label: "calls" }),
      (ctx) => plan(0.95, { do: "change", target: { id: ctx.board.find((b) => b.title === "circle")!.id }, color: "red" }),
    ]);
    await startListening(page);
    await say(page, "A square inside a circle that calls the server.");
    await expect.poll(() => aiShapes(page)).toHaveLength(4);
    await page.evaluate(() => { (window as unknown as { __chalkEditor: { zoomToFit(): void } }).__chalkEditor.zoomToFit(); });
    await page.waitForTimeout(2500);
    const before = await boxes(page);
    const byTitle = (bs: typeof before, t: string) => bs.find((b) => b.title === t)!;
    await say(page, "Make the circle red.");
    await expect(page.getByTestId("activity")).toContainText("Recoloured circle");
    // Grab the circle's ring (its edge, not the square in the middle) and drag it with the mouse.
    const at = await page.evaluate(() => {
      type S = { id: string; meta: Record<string, unknown> };
      const ed = (window as unknown as { __chalkEditor: { getCurrentPageShapes(): S[]; getShapePageBounds(s: S): { x: number; y: number; w: number; h: number }; pageToScreen(p: { x: number; y: number }): { x: number; y: number } } }).__chalkEditor;
      const c = ed.getCurrentPageShapes().find((s) => s.meta.title === "circle")!;
      const b = ed.getShapePageBounds(c);
      return ed.pageToScreen({ x: b.x + b.w / 2, y: b.y + 6 });
    });
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(at.x - 15 * i, at.y + 12 * i);
    await page.mouse.up();
    await page.waitForTimeout(300);
    const after = await boxes(page);
    const dc = { x: byTitle(after, "circle").x - byTitle(before, "circle").x, y: byTitle(after, "circle").y - byTitle(before, "circle").y };
    expect(Math.abs(dc.x)).toBeGreaterThan(50);
    expect(byTitle(after, "square").x - byTitle(before, "square").x).toBeCloseTo(dc.x, 0);
    expect(byTitle(after, "square").y - byTitle(before, "square").y).toBeCloseTo(dc.y, 0);
    const arrowOf = (bs: typeof before) => bs.find((b) => b.svg.includes("arrow: calls"))!;
    expect(arrowOf(after)).not.toEqual(arrowOf(before));
    await page.screenshot({ path: "test-results/hand-drag.png" });
    // Z takes back the recolour but leaves the drawings where the teacher dropped them.
    await page.keyboard.press("Escape");
    await page.keyboard.press("z");
    await expect(page.getByTestId("mic-status")).toBeVisible();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __chalkEditor: { getCurrentPageShapes(): { meta: Record<string, unknown> }[] } }).__chalkEditor.getCurrentPageShapes().find((s) => s.meta.title === "circle")!.meta.tone ?? null)).toBeNull();
    const undone = await boxes(page);
    expect(byTitle(undone, "circle")).toEqual(byTitle(after, "circle"));
    expect(byTitle(undone, "square")).toEqual(byTitle(after, "square"));
  });

  test("a hand drag cancelled with Escape, or undone with Ctrl+Z, leaves the circle, the square inside it and the arrow exactly where they began", async ({ page }) => {
    await fakeDeepgram(page);
    await mockRoutes(page, [
      plan(0.95, draw({ kind: "shape", shape: "circle", title: "circle" }, { ref: "c" }), draw({ kind: "shape", shape: "square", title: "square" }, { at: { relation: "inside", of: { ref: "c" } } }), draw({ kind: "note", style: "text", text: "Server" }, { ref: "s" }), { do: "connect", from: { ref: "c" }, to: { ref: "s" }, label: "calls" }),
    ]);
    await startListening(page);
    await say(page, "A square inside a circle that calls the server.");
    await expect.poll(() => aiShapes(page)).toHaveLength(4);
    await page.evaluate(() => { (window as unknown as { __chalkEditor: { zoomToFit(): void } }).__chalkEditor.zoomToFit(); });
    await page.waitForTimeout(2500);
    const start = (await boxes(page)).map(({ title, x, y, w, h }) => ({ title, x, y, w, h }));
    const ring = await page.evaluate(() => {
      type S = { meta: Record<string, unknown> };
      const ed = (window as unknown as { __chalkEditor: { getCurrentPageShapes(): S[]; getShapePageBounds(s: S): { x: number; y: number; w: number; h: number }; pageToScreen(p: { x: number; y: number }): { x: number; y: number } } }).__chalkEditor;
      const b = ed.getShapePageBounds(ed.getCurrentPageShapes().find((s) => s.meta.title === "circle")!);
      return ed.pageToScreen({ x: b.x + b.w / 2, y: b.y + 6 });
    });
    const dragTo = async (release: boolean) => {
      await page.mouse.move(ring.x, ring.y);
      await page.mouse.down();
      for (let i = 1; i <= 8; i++) await page.mouse.move(ring.x - 20 * i, ring.y + 10 * i);
      if (release) await page.mouse.up();
    };
    const now = async () => (await boxes(page)).map(({ title, x, y, w, h }) => ({ title, x, y, w, h }));
    // Escape mid-drag: tldraw puts the drawing back; nothing it carried along may move twice.
    await dragTo(false);
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await page.waitForTimeout(300);
    expect(await now()).toEqual(start);
    // A finished drag, then tldraw's own undo.
    await dragTo(true);
    await page.waitForTimeout(300);
    expect(await now()).not.toEqual(start);
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForTimeout(300);
    expect(await now()).toEqual(start);
  });

  test("the teacher's handwriting under a new drawing is pushed aside in one piece; Z puts it back", async ({ page }) => {
    await fakeDeepgram(page);
    const find = (ctx: Ctx, t: string) => ctx.board.find((b) => b.title === t)!.id;
    await mockRoutes(page, [heading("Server"), (ctx) => plan(0.95, draw({ kind: "note", style: "text", text: "Database server" }, { at: { relation: "below", of: { id: find(ctx, "Server") } } }))]);
    await startListening(page);
    await say(page, "Today, the server.");
    await expect.poll(() => aiShapes(page)).toHaveLength(1);
    await page.waitForTimeout(1500);
    type Ed = { getCurrentPageShapes(): { id: string; type: string; meta: Record<string, unknown> }[]; getShapePageBounds(s: unknown): { x: number; y: number; w: number; h: number }; pageToScreen(p: { x: number; y: number }): { x: number; y: number } };
    const srv = await page.evaluate(() => {
      const ed = (window as unknown as { __chalkEditor: Ed }).__chalkEditor;
      const b = ed.getShapePageBounds(ed.getCurrentPageShapes().find((s) => s.meta.title === "Server")!);
      return { a: ed.pageToScreen({ x: b.x, y: b.y + b.h + 70 }), z: ed.pageToScreen({ x: b.x + b.w, y: b.y + b.h + 70 }) };
    });
    // Write a "word" by hand with the pen: five short touching strokes under the heading.
    await page.keyboard.press("d");
    for (let i = 0; i < 5; i++) {
      const x = srv.a.x + i * 22, y = srv.a.y;
      await page.mouse.move(x, y);
      await page.mouse.down();
      for (let k = 1; k <= 6; k++) await page.mouse.move(x + k * 4, y + (k % 2 ? 18 : 0));
      await page.mouse.up();
    }
    await page.keyboard.press("v");
    const ink = () => page.evaluate(() => {
      const ed = (window as unknown as { __chalkEditor: Ed }).__chalkEditor;
      return ed.getCurrentPageShapes().filter((s) => s.type === "draw").map((s) => ed.getShapePageBounds(s));
    });
    const before = await ink();
    expect(before).toHaveLength(5);
    const rel = (bs: { x: number; y: number }[]) => bs.map((b) => [Math.round(b.x - bs[0]!.x), Math.round(b.y - bs[0]!.y)]);
    await say(page, "The database sits below the server.");
    await expect.poll(() => aiShapes(page)).toHaveLength(2);
    const after = await ink();
    expect(rel(after)).toEqual(rel(before)); // the word kept its shape
    expect(after[0]!.y).toBeGreaterThan(before[0]!.y); // and moved down, out of the way
    const db = (await boxes(page)).find((b) => b.title === "Database server")!;
    for (const s of after) expect(apart(db, s)).toBe(true);
    await page.screenshot({ path: "test-results/ink-pushed.png" });
    await page.locator("body").click({ position: { x: 5, y: 400 } });
    await page.keyboard.press("z");
    await expect.poll(() => aiShapes(page)).toHaveLength(1);
    expect(await ink()).toEqual(before);
  });

  test("?pack= runs the board as a demo: the pill says so, Deepgram hears the pack's names, every decide names the pack; a bad pack says why", async ({ page }) => {
    await fakeDeepgram(page);
    const sent: Ctx[] = [];
    await page.route("**/api/asr/token", (r) => r.fulfill({ json: { token: "t", expiresIn: 30 } }));
    await page.route("**/api/board/decide", (r) => { if (warm(r)) return r.fulfill({ json: { plan: plan(0), ms: 5 } }); sent.push(r.request().postDataJSON() as Ctx); return r.fulfill({ json: { plan: plan(0), ms: 5 } }); });
    await page.goto("/board?pack=chalkify");
    await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
    await expect(page.getByTestId("mic-status")).toHaveText("Showcase: Chalkify");
    await page.getByTestId("mic-toggle").click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __dg: { urls: string[] } }).__dg.urls.length)).toBeGreaterThan(0);
    const url = new URL(await page.evaluate(() => (window as unknown as { __dg: { urls: string[] } }).__dg.urls.at(-1)!));
    expect(url.searchParams.getAll("keyterm")).toEqual(expect.arrayContaining(["zoom in", "Chalkify", "Deepgram", "tldraw"]));
    await say(page, "Our browser sends your voice to Deepgram.");
    await expect.poll(() => sent.length).toBe(1);
    expect(sent[0]!.pack).toBe("chalkify");
    // A pack that is not there: the pill says why, and the board works without it.
    const bad: Ctx[] = [];
    await page.unroute("**/api/board/decide");
    await page.route("**/api/board/decide", (r) => { if (warm(r)) return r.fulfill({ json: { plan: plan(0), ms: 5 } }); bad.push(r.request().postDataJSON() as Ctx); return r.fulfill({ json: { plan: plan(0), ms: 5 } }); });
    await page.goto("/board?pack=no-such-pack");
    await expect(page.getByTestId("mic-status")).toContainText("Showcase pack didn’t load: no pack named");
    await page.getByTestId("mic-toggle").click();
    await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "listening");
    await say(page, "hello.");
    await expect.poll(() => bad.length).toBe(1);
    expect(bad[0]!.pack).toBeUndefined();
  });

  test("a demo diagram draws in its zones; while the presenter talks a packet runs its arrows; a part named again rings in the brand", async ({ page }) => {
    await fakeDeepgram(page);
    const system = { kind: "diagram", title: "How it works", nodes: [
      { id: "browser", label: "Browser", icon: "browser", group: "In the room" }, { id: "server", label: "App server", icon: "server", group: "Our server" },
      { id: "gemini", label: "Gemini", icon: "chip", group: "Cloud services" },
    ], edges: [{ from: "browser", to: "server", label: "words" }, { from: "server", to: "gemini", label: "asks" }] };
    await mockRoutes(page, [plan(0.95, draw(system))]);
    await page.goto("/board?pack=chalkify");
    await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
    await expect(page.getByTestId("mic-status")).toHaveText("Showcase: Chalkify");
    await page.getByTestId("mic-toggle").click();
    await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "listening");
    await say(page, "The browser sends the words to the app server, and it asks Gemini.");
    await expect.poll(() => aiShapes(page)).toEqual(["chalk-freeform"]);
    for (const zone of ["In the room", "Our server", "Cloud services"]) await expect(page.locator(`[data-part="zone:${zone}"]`).first()).toBeAttached();
    const overlays = () => page.evaluate(() => (window as unknown as { __chalkEditor: { getCurrentPageShapes(): { meta: Record<string, unknown>; props: Record<string, unknown> }[] } }).__chalkEditor
      .getCurrentPageShapes().filter((s) => s.meta.origin === "motion").map((s) => String(s.props.svg)));
    // Right after the drawing nothing else moves; once it has settled, talking sends a packet in the brand colour.
    await page.evaluate(() => (window as unknown as { __dg: { hear(t: string): void } }).__dg.hear("so"));
    expect(await overlays()).toEqual([]);
    await page.waitForTimeout(5200);
    await page.evaluate(() => (window as unknown as { __dg: { hear(t: string): void } }).__dg.hear("so what happens"));
    await expect.poll(async () => (await overlays()).some((svg) => svg.includes("animateMotion") && svg.includes("#3B3FD8"))).toBe(true);
    // Naming a part already drawn ("the backend" is App server's alias) rings it in the brand, and only that part wiggles.
    await page.evaluate(() => {
      const w = window as unknown as { __wiggled: string[] };
      w.__wiggled = [];
      const orig = Element.prototype.animate;
      Element.prototype.animate = function (k, o) {
        if (this.getAttribute("data-part")) w.__wiggled.push(this.getAttribute("data-part")!);
        return orig.call(this, k, o);
      };
    });
    await say(page, "The backend keeps the keys.");
    await expect.poll(async () => (await overlays()).filter((svg) => !svg.includes("animateMotion") && svg.includes("#3B3FD8")).length).toBe(1);
    await expect.poll(() => page.evaluate(() => [...new Set((window as unknown as { __wiggled: string[] }).__wiggled)])).toEqual(["server"]);
    expect(await aiShapes(page)).toEqual(["chalk-freeform"]); // motion is never a drawing of the lesson
  });

  test("the opening: problem, then its strokes morph into the name; the model's copy is dropped; a reload doesn't replay; reduced motion fades", async ({ page }) => {
    await fakeDeepgram(page);
    // The model also writes the name and a picture titled with the tagline: the board draws the opening itself.
    await mockRoutes(page, [plan(0.95, draw({ kind: "note", style: "heading", text: "Chalkify" }), draw({ kind: "doodle", doodle: "person-teaching", title: "Say it, see it" }))]);
    await page.goto("/board?pack=chalkify");
    await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
    await expect(page.getByTestId("mic-status")).toHaveText("Showcase: Chalkify");
    await page.getByTestId("mic-toggle").click();
    await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "listening");
    const opening = () => page.evaluate(() => (window as unknown as { __chalkEditor: { getCurrentPageShapes(): { type: string; props: Record<string, unknown> }[] } }).__chalkEditor
      .getCurrentPageShapes().filter((s) => s.type === "chalk-opening").map((s) => String(s.props.text)));
    await say(page, "Slide decks are dead, so we built Chalkify.");
    await expect.poll(opening).toEqual(["slide decks"]);
    await expect(page.locator('[data-shape-type="chalk-opening"] path[stroke="#6B6C75"]').first()).toBeAttached(); // grey
    await expect.poll(opening, { timeout: 6000 }).toEqual(["Chalkify"]);
    await expect(page.locator(".chalk-mf")).toHaveCount(10); // 2 scratch frames + 8 morph frames
    await expect(page.locator(".chalk-mend")).toHaveCSS("opacity", "1", { timeout: 3000 }); // and the name stays
    await expect(page.locator('.chalk-mend path[stroke="#3B3FD8"]').first()).toBeAttached();
    expect(await aiShapes(page)).toEqual(["chalk-opening"]); // the model's heading and picture were dropped
    await expect(page.getByTestId("activity")).toContainText("Drew Chalkify");
    // A reload shows the name as it rests, without playing the morph again.
    await page.reload();
    await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
    await expect.poll(opening).toEqual(["Chalkify"]);
    await expect(page.locator('[data-shape-type="chalk-opening"] path').first()).toBeAttached();
    await expect(page.locator(".chalk-mf")).toHaveCount(0);
    // Reduced motion: no frames, the next step fades in.
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.getByTestId("mic-toggle").click();
    await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "listening");
    await say(page, "Say it. See it.");
    await expect.poll(opening).toEqual(["Say it. See it."]);
    await expect(page.locator(".chalk-mf").first()).toHaveCSS("display", "none");
    await expect(page.locator(".chalk-mend")).toHaveCSS("opacity", "1", { timeout: 1000 });
  });

  test("the team intro: each teammate named joins the team, only they draw in; a photo is clipped to the circle; the model's name note is dropped", async ({ page }) => {
    await fakeDeepgram(page);
    await page.route("**/api/demo/pack**", async (r) => {
      const body = await (await r.fetch()).json();
      body.team = { product: "Chalkify", brand: "#3B3FD8", members: [{ name: "Asha Rao", role: "engineer", photo: "/stickers/apple.svg" }, { name: "Ben Ito", role: "design" }] };
      await r.fulfill({ json: body });
    });
    await mockRoutes(page, [plan(0.95, draw({ kind: "note", style: "text", text: "Asha Rao" })), plan(0)]);
    await page.goto("/board?pack=chalkify");
    await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
    await expect(page.getByTestId("mic-status")).toHaveText("Showcase: Chalkify");
    await page.getByTestId("mic-toggle").click();
    await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "listening");
    await say(page, "I built this with Asha.");
    await expect.poll(() => aiShapes(page)).toEqual(["chalk-freeform"]);
    const team = page.locator('[data-shape-type="chalk-freeform"]').first();
    await expect(team.locator('[data-part="member:0"]').first()).toBeAttached();
    await expect(team.locator('image[href="/stickers/apple.svg"][clip-path]').first()).toBeAttached();
    await expect(page.getByTestId("activity")).toContainText("Drew Asha Rao");
    await page.waitForTimeout(1600); // the model's note "Asha Rao" came back meanwhile, and was dropped
    expect(await aiShapes(page)).toEqual(["chalk-freeform"]);
    await say(page, "And Ben Ito does design.");
    await expect(team.locator('[data-part="member:1"]').first()).toBeAttached();
    await expect(team.locator('[data-part="member:1"] [data-label="B"]').first()).toBeAttached(); // no photo: the initial
    expect(await aiShapes(page)).toEqual(["chalk-freeform"]); // one team drawing, grown
  });

  test("the closing: everything shows, the recap pictures what was drawn, then the call to action turns back into the name", async ({ page }) => {
    await fakeDeepgram(page);
    const system = { kind: "diagram", title: "How it listens", nodes: [{ id: "browser", label: "Browser", icon: "browser" }, { id: "deepgram", label: "Deepgram", icon: "mic" }], edges: [{ from: "browser", to: "deepgram", label: "audio" }] };
    await mockRoutes(page, [plan(0.95, draw(system)), plan(0.95, draw({ kind: "note", style: "heading", text: "Try Chalkify today" }))]);
    await page.goto("/board?pack=chalkify");
    await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
    await expect(page.getByTestId("mic-status")).toHaveText("Showcase: Chalkify");
    await page.getByTestId("mic-toggle").click();
    await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "listening");
    await say(page, "First, it listens: the browser streams audio to Deepgram.");
    await expect.poll(() => aiShapes(page)).toEqual(["chalk-freeform"]);
    await say(page, "So, try Chalkify today.");
    const closing = () => page.evaluate(() => (window as unknown as { __chalkEditor: { getCurrentPageShapes(): { type: string; meta: Record<string, unknown>; props: Record<string, unknown> }[] } }).__chalkEditor
      .getCurrentPageShapes().filter((s) => s.meta.ai_kind === "recap" || s.meta.ai_kind === "closing").map((s) => `${String(s.meta.ai_kind)}:${String(s.meta.title)}`));
    await expect.poll(closing, { timeout: 4000 }).toEqual(["recap:Recap", "closing:Try Chalkify today"]);
    const recap = page.locator('[data-part="recap:0"]').first();
    await expect(recap.locator('[data-label="How it listens"]')).toBeAttached(); // the topic it pictures
    await expect(page.locator('[data-part="recap:0:pic"] image').first()).toBeAttached({ timeout: 4000 }); // the exported drawing
    await expect.poll(closing, { timeout: 5000 }).toEqual(["recap:Recap", "closing:Chalkify"]);
    await expect(page.locator(".chalk-mf")).toHaveCount(8); // the bookend morph
    await expect(page.locator(".chalk-mend")).toHaveCSS("opacity", "1", { timeout: 3000 });
    expect((await aiShapes(page)).filter((t) => t === "chalk-hand")).toEqual([]); // the model's copy of the call to action was dropped
  });

  test("lesson strip: names the lesson from its heading, renames, adds and switches boards, undo stays on its board, the switcher reopens after a pick, download needs a drawing", async ({ page }) => {
    await fakeDeepgram(page);
    await mockRoutes(page, [heading("Forces"), heading("Rivers")]);
    await startListening(page);
    const strip = page.getByTestId("lesson-strip");
    const shapesOn = (i: number) => page.evaluate((n) => {
      const ed = (window as unknown as { __chalkEditor: { getPages(): { id: string }[]; getSortedChildIdsForParent(id: string): string[] } }).__chalkEditor;
      return ed.getSortedChildIdsForParent(ed.getPages()[n]!.id).length;
    }, i);
    await expect(page.getByTestId("lesson-title")).toHaveText("Untitled talk");

    await say(page, "Today we will learn forces.");
    await expect(page.getByTestId("lesson-title")).toHaveText("Forces");

    // A second board: fresh name, its own drawings, and undo there must not touch board 1.
    await page.getByTestId("board-switcher").click();
    await page.getByRole("menuitem", { name: "New board" }).click();
    await expect(page.getByTestId("board-switcher")).toHaveAccessibleName("Board 2 of 2");
    await expect(page.getByTestId("lesson-title")).toHaveText("Untitled talk");
    await strip.getByTestId("strip-undo").click();
    await expect(page.getByTestId("mic-status")).toHaveText("Nothing to undo");
    expect(await shapesOn(0)).toBe(1);
    await say(page, "Now, rivers.");
    await expect(page.getByTestId("lesson-title")).toHaveText("Rivers");
    await strip.getByTestId("strip-undo").click();
    await expect.poll(() => shapesOn(1)).toBe(0);
    expect(await shapesOn(0)).toBe(1);

    // Rename: Enter saves, Escape cancels, an empty name gives the board back to its heading.
    await page.getByTestId("lesson-title").click();
    await page.getByTestId("lesson-title-input").fill("Water");
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("lesson-title")).toHaveText("Water");
    await page.getByTestId("lesson-title").click();
    await page.getByTestId("lesson-title-input").fill("Not kept");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("lesson-title")).toHaveText("Water");

    await page.getByTestId("board-switcher").click();
    await expect(page.getByRole("menuitemcheckbox", { name: "Water" })).toHaveAttribute("aria-checked", "true");
    await page.getByRole("menuitemcheckbox", { name: "Forces" }).click();
    await expect(page.getByTestId("board-switcher")).toHaveAccessibleName("Board 1 of 2");
    await expect(page.getByTestId("lesson-title")).toHaveText("Forces");

    // Download works only with something on the board.
    await expect(page.getByTestId("strip-download")).toBeEnabled();
    await page.getByTestId("board-switcher").click();
    await page.getByRole("menuitemcheckbox", { name: "Water" }).click();
    await expect(page.getByTestId("strip-download")).toBeDisabled();
  });

  test("the board stays a light whiteboard in a dark OS, even after dark mode was saved", async ({ page }) => {
    await fakeDeepgram(page);
    await mockRoutes(page, []);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/board");
    await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
    await page.evaluate(() => (window as unknown as { __chalkEditor: { user: { updateUserPreferences(p: object): void } } }).__chalkEditor.user.updateUserPreferences({ colorScheme: "dark" }));
    await page.reload();
    await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
    await expect(page.locator(".tl-container").first()).toHaveClass(/tl-theme__light/);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(page.getByTestId("particle-wave")).toHaveAttribute("data-surface", /^#fff(fff)?$/i); // the dock's body is drawn light
  });

  test("live dock: no words on it; opens into the waveform on WebGL, follows listening and drawing, notices pop above, closes back to the mic", async ({ page }) => {
    await fakeDeepgram(page);
    let release: () => void = () => undefined;
    await page.route("**/api/asr/token", (r) => r.fulfill({ json: { token: "t", expiresIn: 30 } }));
    await page.route("**/api/board/decide", async (r) => {
      await new Promise<void>((res) => (release = res));
      await r.fulfill({ json: { plan: heading("Forces"), ms: 5 } });
    });
    await page.goto("/board");
    await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
    const dock = page.getByTestId("mic-pill"), wave = page.getByTestId("particle-wave");
    await expect(wave).toHaveAttribute("data-mode", "idle");
    await expect(dock).toHaveAttribute("data-live", "false");
    await expect(page.getByTestId("dock-bubble")).toHaveCount(0); // nothing to read on the dock; the status is for screen readers
    await expect(page.getByTestId("mic-status")).toHaveText("Ready when you are");
    expect(await wave.evaluate((c: HTMLCanvasElement) => !!c.getContext("webgl2"))).toBe(true);

    await page.getByTestId("mic-toggle").click();
    await expect(dock).toHaveAttribute("data-live", "true");
    await expect(wave).toHaveAttribute("data-mode", "listening");
    await expect(page.getByTestId("mic-toggle")).toHaveAccessibleName("Stop listening");
    // The button rides to the right end as the pill opens.
    await expect.poll(async () => (await page.getByTestId("mic-toggle").boundingBox())!.x - (await dock.boundingBox())!.x).toBeGreaterThan(130);

    await say(page, "Today we will learn forces.");
    await expect(wave).toHaveAttribute("data-mode", "thinking");
    release();
    await expect(wave).toHaveAttribute("data-mode", "listening");

    await page.getByTestId("strip-undo").click();
    await expect(page.getByTestId("dock-bubble")).toHaveText("Undone");
    await expect(page.getByTestId("dock-bubble")).toHaveCount(0, { timeout: 6000 });

    await page.getByTestId("mic-toggle").click();
    await expect(dock).toHaveAttribute("data-live", "false");
    await expect(wave).toHaveAttribute("data-mode", "idle");
    await expect(page.getByTestId("mic-toggle")).toHaveAccessibleName("Start listening");
    // Closed again: the button back in the middle.
    await expect.poll(async () => {
      const b = (await page.getByTestId("mic-toggle").boundingBox())!, d = (await dock.boundingBox())!;
      return Math.round(b.x + b.width / 2 - (d.x + d.width / 2));
    }).toBe(0);
  });

  test("the tool bar runs down the left edge and there is no style panel", async ({ page }) => {
    await fakeDeepgram(page);
    await mockRoutes(page, []);
    await page.goto("/board");
    await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
    const bar = page.locator(".tlui-main-toolbar--vertical");
    await expect(bar).toBeVisible();
    const box = (await bar.boundingBox())!;
    expect(box.x).toBeLessThan(20);
    expect(box.height).toBeGreaterThan(box.width);
    await expect(page.locator(".tlui-main-toolbar--horizontal, .tlui-style-panel")).toHaveCount(0);
  });

  test("?clean hides tldraw's menus and toolbars for recording; the mic pill and activity line stay", async ({ page }) => {
    await fakeDeepgram(page);
    await mockRoutes(page, []);
    await page.goto("/board");
    await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
    await expect(page.locator(".tlui-toolbar").first()).toBeVisible();
    await page.goto("/board?pack=chalkify&clean");
    await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
    await expect(page.getByTestId("mic-status")).toHaveText("Showcase: Chalkify");
    await expect(page.locator(".tlui-toolbar, .tlui-style-panel, .tlui-menu-zone")).toHaveCount(0);
    await expect(page.getByTestId("mic-toggle")).toBeVisible();
  });

  test("a topic heading is looked up once in the background, and its notes go with the next request", async ({ page }) => {
    await fakeDeepgram(page);
    const topics: string[] = [];
    const sent: Ctx[] = [];
    await page.route("**/api/asr/token", (r) => r.fulfill({ json: { token: "t", expiresIn: 30 } }));
    await page.route("**/api/board/research", (r) => {
      topics.push((r.request().postDataJSON() as { topic: string }).topic);
      return r.fulfill({ json: { notes: { topic: "The water cycle", things: [{ label: "Sun", icon: "sun" }, { label: "Clouds", icon: "cloud" }], links: [{ from: "Sun", to: "Clouds", verb: "heats" }], order: ["Sun", "Clouds"], sources: ["https://example.org"] } } });
    });
    const answers = [heading("The water cycle"), plan(0)];
    await page.route("**/api/board/decide", (r) => { if (warm(r)) return r.fulfill({ json: { plan: plan(0), ms: 5 } }); sent.push(r.request().postDataJSON() as Ctx); return r.fulfill({ json: { plan: answers.shift() ?? plan(0), ms: 5 } }); });
    await page.goto("/board");
    await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
    await page.getByTestId("mic-toggle").click();
    await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "listening");
    await say(page, "Today we learn the water cycle.");
    await expect.poll(() => aiShapes(page)).toHaveLength(1);
    await expect.poll(() => topics).toEqual(["The water cycle"]);
    await say(page, "The sun heats the sea.");
    await expect.poll(() => sent.length).toBe(2);
    expect(sent[0]!.notes).toBeUndefined();
    expect(sent[1]!.notes).toBe("The water cycle: Sun [sun], Clouds [cloud]\nlinks: Sun -> Clouds (heats)\nusual order: Sun, Clouds");
  });

  test("a pointing ring still on the board when the page reloads is gone after the reload", async ({ page }) => {
    await fakeDeepgram(page);
    const find = (ctx: Ctx, t: string) => ctx.board.find((b) => b.title === t)!.id;
    await mockRoutes(page, [heading("Forces"), (ctx) => plan(0.95, { do: "animate", target: { id: find(ctx, "Forces") }, motion: "point" })]);
    await startListening(page);
    await say(page, "Today we will learn forces.");
    await expect.poll(() => aiShapes(page)).toHaveLength(1);
    await say(page, "Look at this heading.");
    const overlays = () => page.evaluate(() => (window as unknown as { __chalkEditor: { getCurrentPageShapes(): { meta: Record<string, unknown> }[] } }).__chalkEditor.getCurrentPageShapes().filter((s) => s.meta.origin === "highlight").length);
    await expect.poll(overlays).toBe(1);
    await page.waitForTimeout(500); // the board saves itself
    await page.reload();
    await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
    await page.waitForTimeout(500);
    expect(await overlays()).toBe(0);
    expect(await aiShapes(page)).toHaveLength(1);
  });

  test("AI busy shows a notice and keeps listening; stop turns everything off", async ({ page }) => {
    await fakeDeepgram(page);
    await page.route("**/api/asr/token", (r) => r.fulfill({ json: { token: "t" } }));
    await page.route("**/api/board/decide", (r) => r.fulfill({ status: 503, json: { error: "busy" } }));
    await startListening(page);
    await page.evaluate(() => (window as unknown as { __dg: { say(t: string): void } }).__dg.say("Today, forces."));
    await expect(page.getByTestId("mic-status")).toContainText("AI busy");
    await page.getByTestId("mic-toggle").click();
    await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "off");
  });

  test("speech service unavailable: clear message and a retry button", async ({ page }) => {
    await fakeDeepgram(page);
    await page.route("**/api/asr/token", (r) => r.fulfill({ status: 502, json: { error: "asr_unavailable" } }));
    await page.goto("/board");
    await page.getByTestId("mic-toggle").click();
    await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "asrDown", { timeout: 15_000 });
    await expect(page.getByTestId("mic-toggle")).toHaveText("Try again");
  });
});

test.describe("with the mic blocked", () => {
  test.use({ permissions: [] });
  test("says how to fix it and offers a retry", async ({ page }) => {
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("denied", "NotAllowedError"));
    });
    await page.goto("/board");
    await page.getByTestId("mic-toggle").click();
    await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "micBlocked");
    await expect(page.getByTestId("mic-status")).toContainText("Allow the microphone");
    await expect(page.getByTestId("mic-toggle")).toHaveText("Try again");
  });
});

test("phone width: the pill fits with no horizontal scroll", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto("/board");
  const box = await page.getByTestId("mic-pill").boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(375);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
