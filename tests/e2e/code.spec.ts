// Code on the real board, with the model mocked: a program written with its indentation, run step by step (the
// line marker, the data, the caption), steered by voice without the model, taken back with Z, and a run that can't be
// worked out said plainly. Desktop and phone sizes.
import { expect, test, type Page } from "./fixtures";
import { draw, fakeDeepgram, mockRoutes, plan, say, startListening } from "./harness";

const LINES = ["class Stack:", "    def __init__(self):", "        self.items = []", "", "    def push(self, x):", "        self.items.append(x)", "", "    def pop(self):", "        return self.items.pop()", "", "s = Stack()", "s.push(3)", "s.push(5)", "s.pop()"];
const code = { kind: "code", title: "A stack with push and pop", language: "Python", lines: LINES, notes: [{ line: 6, text: "adds x on top" }, { line: 9, text: "removes the top" }] };
const v = (items: string[]) => ({ view: "items", items });
const TRACE = {
  input: "push 3, push 5, pop", result: "3 is left on the stack.",
  views: [{ id: "items", kind: "stack", label: "s.items" }],
  steps: [
    { line: 11, say: "A new, empty stack.", set: [v([])] },
    { line: 12, say: "push(3): 3 goes on top.", set: [v(["3"])] },
    { line: 13, say: "push(5): 5 goes on top of 3.", set: [v(["3", "5"])] },
    { line: 14, say: "pop(): 5 comes off the top.", set: [v(["3"])] },
  ],
};

/** The code drawing as the board holds it: its program, its run state, and what it says right now. */
const codeShape = (page: Page) =>
  page.evaluate(() => {
    type S = { id: string; type: string; props: Record<string, unknown>; meta: Record<string, unknown> };
    const ed = (window as unknown as { __chalkEditor: { getCurrentPageShapes(): S[] } }).__chalkEditor;
    const s = ed.getCurrentPageShapes().find((x) => x.type === "chalk-code");
    if (!s) return null;
    const label = document.querySelector(`[data-shape-id="${s.id}"] svg[role="img"]`)?.getAttribute("aria-label") ?? "";
    const p = JSON.parse(String(s.props.payload)) as { lines: string[]; trace?: unknown };
    return { id: s.id, lines: p.lines, ran: !!p.trace, run: s.meta.run as { from: number; paused?: boolean } | undefined, label };
  });

async function writeAndRun(page: Page, trace: unknown = TRACE, status = 200) {
  await fakeDeepgram(page);
  const asked: unknown[] = [];
  await page.route("**/api/board/trace", (r) => { asked.push(r.request().postDataJSON()); return r.fulfill({ status, json: status === 200 ? { trace } : { error: "no_trace" } }); });
  await mockRoutes(page, [plan(0.95, draw(code, { ref: "c" }), { do: "animate", target: { ref: "c" }, motion: "run" })]);
  await startListening(page);
  await say(page, "Write a stack in Python and run it: push 3, push 5, then pop.");
  return asked;
}

test.describe("code", () => {
  test("written with its indentation, then run step by step; voice steers it; Z takes the run back", async ({ page }) => {
    const asked = await writeAndRun(page);
    await expect.poll(async () => (await codeShape(page))?.lines).toEqual(LINES);
    // The run is worked out from the program and what was said.
    await expect.poll(() => asked.length).toBe(1);
    expect(asked[0]).toMatchObject({ language: "Python", lines: LINES });
    expect(String((asked[0] as { said: string }).said)).toContain("push 3, push 5, then pop");
    await expect.poll(async () => (await codeShape(page))?.ran).toBe(true);
    await expect(page.getByTestId("activity")).toContainText("Running A stack with push and pop step by step");
    await expect.poll(async () => (await codeShape(page))?.label).toContain("A new, empty stack.");
    // The clock moves it on by itself.
    await expect.poll(async () => (await codeShape(page))?.label, { timeout: 8000 }).toContain("push(3): 3 goes on top.");
    await page.screenshot({ path: "test-results/code-run-desktop.png" });
    // Voice controls run in the browser, no model call. Where it pauses depends on the machine's speed, so each check
    // is against the step it paused at.
    await say(page, "Pause.");
    await expect.poll(async () => (await codeShape(page))?.run?.paused).toBe(true);
    await expect(page.getByTestId("activity")).toContainText("Paused the run");
    const p = (await codeShape(page))!.run!.from, says = (k: number) => TRACE.steps[k]!.say;
    await expect.poll(async () => (await codeShape(page))?.label).toContain(says(p));
    await page.waitForTimeout(3000);
    expect((await codeShape(page))!.label).toContain(says(p)); // held
    if (p < 3) {
      await say(page, "Next step.");
      await expect.poll(async () => (await codeShape(page))?.run?.from).toBe(p + 1);
      await expect.poll(async () => (await codeShape(page))?.label).toContain(says(p + 1));
      await say(page, "Step back.");
      await expect.poll(async () => (await codeShape(page))?.run?.from).toBe(p);
      await expect.poll(async () => (await codeShape(page))?.label).toContain(says(p));
    }
    for (let k = p; k < 3; k++) {
      await say(page, "Next step.");
      await expect.poll(async () => (await codeShape(page))?.run?.from).toBe(k + 1);
    }
    await expect.poll(async () => (await codeShape(page))?.label).toContain(says(3));
    await say(page, "Play.");
    await expect.poll(async () => (await codeShape(page))?.run?.paused).toBeUndefined();
    await expect.poll(async () => (await codeShape(page))?.label, { timeout: 10_000 }).toContain("3 is left on the stack.");
    await page.screenshot({ path: "test-results/code-run-done.png" });
    // Z takes the run back (the program alone), then the program.
    await page.locator("body").click({ position: { x: 5, y: 400 } });
    await page.keyboard.press("z");
    await expect.poll(async () => (await codeShape(page))?.ran).toBe(false);
    await page.keyboard.press("z");
    await expect.poll(() => codeShape(page)).toBeNull();
  });

  test("a run that can't be worked out is said plainly, and the code stays", async ({ page }) => {
    await writeAndRun(page, null, 502);
    await expect(page.getByTestId("activity")).toContainText("Couldn’t work out how that code runs");
    const s = await codeShape(page);
    expect(s?.lines).toEqual(LINES);
    expect(s?.ran).toBe(false);
  });

  test("on a phone held sideways the run fits the board and reads", async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await writeAndRun(page);
    await expect.poll(async () => (await codeShape(page))?.ran, { timeout: 10_000 }).toBe(true);
    await page.waitForTimeout(1600);
    await page.screenshot({ path: "test-results/code-run-phone.png" });
    const fits = await page.evaluate(() => {
      const el = document.querySelector('[data-shape-type="chalk-code"]') ?? document.querySelector("svg[role=img][aria-label*='stack']");
      const r = el!.getBoundingClientRect();
      return r.width > 100 && r.left >= -2 && r.right <= window.innerWidth + 2;
    });
    expect(fits).toBe(true);
  });
});
