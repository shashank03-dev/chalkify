// Deterministic end-to-end: real page, real tldraw, real shapes. Deepgram is a fake socket we script,
// and the two API routes are answered by the test. No network, no keys.
import { expect, test, type Page } from "@playwright/test";

type Decision = { action: string; confidence: number; items: unknown[] };
const heading = (text: string, confidence = 0.95): Decision => ({ action: "draw", confidence, items: [{ kind: "note", style: "heading", text }] });
const block: Decision = { action: "draw", confidence: 0.95, items: [{ kind: "component", component: "cmp_free_body_block", version: "1.0.0", params: { angle_deg: 30 }, title: "Block on incline" }] };

/** Fake Deepgram: opens when asked, and lets the test "say" finished sentences. */
async function fakeDeepgram(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __dg: { say(t: string): void; sockets: number }; WebSocket: unknown };
    const sockets: { onmessage: ((e: { data: string }) => void) | null }[] = [];
    w.__dg = {
      sockets: 0,
      say(text: string) {
        const ws = sockets.at(-1);
        ws?.onmessage?.({ data: JSON.stringify({ type: "Results", is_final: true, speech_final: true, channel: { alternatives: [{ transcript: text }] } }) });
      },
    };
    class FakeWs {
      readyState = 0;
      binaryType = "blob";
      onopen: (() => void) | null = null;
      onmessage: ((e: { data: string }) => void) | null = null;
      onclose: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        sockets.push(this);
        w.__dg.sockets++;
        setTimeout(() => { this.readyState = 1; this.onopen?.(); }, 10);
      }
      send() {}
      close() { this.readyState = 3; }
    }
    // Only Deepgram is faked; Next's own dev socket keeps the real WebSocket.
    const Real = window.WebSocket;
    w.WebSocket = function (url: string, protocols?: string | string[]) {
      return String(url).startsWith("wss://api.deepgram.com") ? new FakeWs() : new Real(url, protocols);
    };
  });
}

async function mockRoutes(page: Page, answers: Decision[]) {
  await page.route("**/api/asr/token", (r) => r.fulfill({ json: { token: "t", expiresIn: 30 } }));
  await page.route("**/api/board/decide", (r) => r.fulfill({ json: { decision: answers.shift() ?? { action: "none", confidence: 0, items: [] }, ms: 5 } }));
}

// A fake mic device for every test (the blocked-mic test overrides getUserMedia itself).
test.use({ launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] } });

const aiShapes = (page: Page) =>
  page.evaluate(() => {
    const ed = (window as unknown as { __chalkEditor: { getCurrentPageShapes(): { type: string; meta: Record<string, unknown> }[] } }).__chalkEditor;
    return ed.getCurrentPageShapes().filter((s) => s.meta.origin === "ai").sort((a, b) => Number(a.meta.appear_at) - Number(b.meta.appear_at)).map((s) => s.type);
  });

async function startListening(page: Page) {
  await page.goto("/");
  await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
  await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "off");
  await page.getByTestId("mic-toggle").click();
  await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "listening");
}

test.describe("with a working mic", () => {
  test.use({ permissions: ["microphone"] });

  test("a clear sentence draws at once; an unsure one waits as a preview for Tab, Esc skips, Z undoes", async ({ page }) => {
    await fakeDeepgram(page);
    await mockRoutes(page, [heading("Forces"), heading("Inertia", 0.7), heading("Momentum", 0.7)]);
    await startListening(page);

    await page.evaluate(() => (window as unknown as { __dg: { say(t: string): void } }).__dg.say("Today we will learn forces."));
    await expect.poll(() => aiShapes(page)).toEqual(["chalk-hand"]);

    await page.evaluate(() => (window as unknown as { __dg: { say(t: string): void } }).__dg.say("Maybe inertia."));
    await expect(page.getByTestId("preview-title")).toHaveText("Inertia");
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("preview")).toHaveCount(0);
    await expect.poll(() => aiShapes(page)).toHaveLength(2);

    await page.evaluate(() => (window as unknown as { __dg: { say(t: string): void } }).__dg.say("Or momentum."));
    await expect(page.getByTestId("preview-title")).toHaveText("Momentum");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("preview")).toHaveCount(0);
    expect(await aiShapes(page)).toHaveLength(2);

    await page.keyboard.press("z");
    await expect.poll(() => aiShapes(page)).toHaveLength(1);
    await expect(page.getByTestId("mic-status")).toHaveText("Undone");
  });

  test("while the AI thinks, a pen mark shows where the drawing will go, then it gives way to the drawing", async ({ page }) => {
    await fakeDeepgram(page);
    let release: () => void = () => undefined;
    await page.route("**/api/asr/token", (r) => r.fulfill({ json: { token: "t", expiresIn: 30 } }));
    await page.route("**/api/board/decide", async (r) => {
      await new Promise<void>((res) => (release = res));
      await r.fulfill({ json: { decision: heading("Forces"), ms: 5 } });
    });
    await startListening(page);
    await page.evaluate(() => (window as unknown as { __dg: { say(t: string): void } }).__dg.say("Today, forces."));
    await expect(page.getByTestId("thinking-mark")).toBeVisible();
    release();
    await expect(page.getByTestId("thinking-mark")).toHaveCount(0);
    await expect.poll(() => aiShapes(page)).toEqual(["chalk-hand"]);
  });

  test("the preview's Add button works without a keyboard", async ({ page }) => {
    await fakeDeepgram(page);
    await mockRoutes(page, [heading("Inertia", 0.7)]);
    await startListening(page);
    await page.evaluate(() => (window as unknown as { __dg: { say(t: string): void } }).__dg.say("Maybe inertia."));
    await page.getByRole("button", { name: "Add this drawing (Tab)" }).click();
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
    const tree = { action: "draw", confidence: 0.95, items: [{ kind: "diagram", title: "Tree", nodes: [{ id: "root", label: "Root" }, { id: "kid", label: "Child" }], edges: [{ from: "root", to: "kid" }] }] };
    let calls = 0;
    await page.route("**/api/asr/token", (r) => r.fulfill({ json: { token: "t", expiresIn: 30 } }));
    await page.route("**/api/board/decide", (r) => {
      calls++;
      const ctx = r.request().postDataJSON() as { board: { id: string; parts?: { id: string }[] }[] };
      const decision = ctx.board.length
        ? { action: "command", confidence: 0.95, items: [], ops: [{ op: "highlight", target: { id: ctx.board[0]!.id, part: ctx.board[0]!.parts![0]!.id } }] }
        : tree;
      return r.fulfill({ json: { decision, ms: 5 } });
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
    const tree = { action: "draw", confidence: 0.95, items: [{ kind: "component", component: "cmp_binary_tree", version: "1.0.0", params: {}, title: "BST" }] };
    await page.route("**/api/asr/token", (r) => r.fulfill({ json: { token: "t", expiresIn: 30 } }));
    await page.route("**/api/board/decide", (r) => {
      const ctx = r.request().postDataJSON() as { board: { id: string; parts?: { id: string }[] }[] };
      const b = ctx.board[0];
      const decision = b ? { action: "command", confidence: 0.95, items: [], ops: [{ op: "highlight", target: { id: b.id, part: b.parts!.find((p) => p.id === "root")!.id } }] } : tree;
      return r.fulfill({ json: { decision, ms: 5 } });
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
    const visibleVariants = () => svg.evaluate((el) => [...el.querySelectorAll("[data-boil-variant]")].filter((g) => getComputedStyle(g).display !== "none").map((g) => g.getAttribute("data-boil-variant")).join(""));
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
    const plassey: Decision = { action: "draw", confidence: 0.9, items: [{ kind: "note", style: "heading", text: "The Battle of Plassey" }, { kind: "diagram", title: "Forces at Plassey", nodes: [{ id: "b", label: "British", icon: "soldier", color: "red" }, { id: "n", label: "Nawab Siraj", icon: "crown", color: "purple" }, { id: "f", label: "Battle", icon: "swords" }], edges: [{ from: "b", to: "f" }, { from: "n", to: "f" }] }] };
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

  test("one sentence with a law and a setup: both drawn, and the camera frames both", async ({ page }) => {
    const two: Decision = { action: "draw", confidence: 0.95, items: [{ kind: "formula", tex: "F = m a", variables: [{ symbol: "F", meaning: "net force" }, { symbol: "m", meaning: "mass" }, { symbol: "a", meaning: "acceleration" }], title: "F = ma" }, (block.items[0] as object)] };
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
    await page.goto("/");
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
    await page.goto("/");
    await page.getByTestId("mic-toggle").click();
    await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "micBlocked");
    await expect(page.getByTestId("mic-status")).toContainText("Allow the microphone");
    await expect(page.getByTestId("mic-toggle")).toHaveText("Try again");
  });
});

test("phone width: the pill fits with no horizontal scroll", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  await page.goto("/");
  const box = await page.getByTestId("mic-pill").boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(375);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
