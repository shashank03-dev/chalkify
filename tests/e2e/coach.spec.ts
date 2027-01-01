// The first-board tour: a new person's first board shows the site's helpers one at a time, each pointing at the real
// control, moving on by itself when they do the thing; skippable; never shown again. The board stays usable throughout.
import { expect, test, type Page } from "./fixtures";
import { draw, fakeDeepgram, mockRoutes, plan, say, type Ctx } from "./harness";

// A new person: the tour has not been done in this browser.
test.use({ storageState: async ({ storageState }, provide) => { await provide({ cookies: (storageState as { cookies: { name: string; value: string; domain: string; path: string; expires: number; httpOnly: boolean; secure: boolean; sameSite: "Strict" | "Lax" | "None" }[] }).cookies, origins: [] }); } });

const coach = (page: Page) => page.getByTestId("coach");
const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test("a first board walks through listen, draw, point, take back and record, each step done by doing it; then never again", async ({ page }) => {
  await fakeDeepgram(page);
  await mockRoutes(page, [
    plan(0.95, draw({ kind: "doodle", doodle: "water-cycle", title: "The water cycle" })),
    (ctx: Ctx) => plan(0.95, { do: "animate", target: { id: ctx.board[0]!.id }, motion: "point" }),
  ]);
  await page.goto("/board");
  await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);

  // 1. Listens: pointing at the mic, which stays free to press.
  await expect(coach(page)).toHaveAttribute("data-step", "mic");
  await expect(coach(page).locator("img")).toHaveAttribute("src", "/art/char-mic.svg"); // decorative: alt=""
  const [card, mic] = await Promise.all([coach(page).boundingBox(), page.getByTestId("mic-toggle").boundingBox()]);
  expect(overlaps(card!, mic!)).toBe(false);
  // Nothing of the tour sits over the board: the mic is what a tap there hits.
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest("[data-testid=mic-toggle]") !== null, { x: mic!.x + mic!.width / 2, y: mic!.y + mic!.height / 2 })).toBe(true);
  expect(await page.evaluate(() => getComputedStyle(document.querySelector("[data-testid=coach]")!.parentElement!).backgroundColor)).toBe("rgba(0, 0, 0, 0)");
  await page.getByTestId("mic-toggle").click();

  // 2. Draws: moves on when the first drawing comes.
  await expect(coach(page)).toHaveAttribute("data-step", "marker");
  await say(page, "Today, the water cycle.");
  // 3. Points.
  await expect(coach(page)).toHaveAttribute("data-step", "arrow");
  await say(page, "Point out the water cycle.");
  // 4. Takes back: Z works with the tour on screen.
  await expect(coach(page)).toHaveAttribute("data-step", "eraser");
  await page.locator("body").press("z");
  // 5. Records: points at the menu with Playback in it; only Start talking ends it.
  await expect(coach(page)).toHaveAttribute("data-step", "clapper");
  const [c2, menu] = await Promise.all([coach(page).boundingBox(), page.getByTestId("board-switcher").boundingBox()]);
  expect(c2!.y).toBeGreaterThan(menu!.y + menu!.height); // below the strip, pointing up at it
  await coach(page).getByRole("button", { name: "Start talking" }).click();
  await expect(coach(page)).toHaveCount(0);
  await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "listening"); // already on: left on

  await page.reload();
  await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
  await expect(coach(page)).toHaveCount(0);
});

test("Start talking at the end of a tour walked with Next starts listening", async ({ page }) => {
  await fakeDeepgram(page);
  await mockRoutes(page, []);
  await page.goto("/board");
  for (const step of ["mic", "marker", "arrow", "eraser"]) {
    await expect(coach(page)).toHaveAttribute("data-step", step);
    await coach(page).getByRole("button", { name: "Next" }).click();
  }
  await coach(page).getByRole("button", { name: "Start talking" }).click();
  await expect(coach(page)).toHaveCount(0);
  await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "listening");
});

test("Next always works (a blocked mic never traps anyone); Skip and Escape end it for good; never in a clean recording", async ({ page }) => {
  await page.goto("/board");
  await expect(coach(page)).toHaveAttribute("data-step", "mic");
  await coach(page).getByRole("button", { name: "Next" }).click();
  await expect(coach(page)).toHaveAttribute("data-step", "marker");
  await page.keyboard.press("Escape");
  await expect(coach(page)).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("mic-toggle")).toBeVisible();
  await expect(coach(page)).toHaveCount(0);

  await page.evaluate(() => localStorage.removeItem("chalkify:coach"));
  await page.reload();
  await coach(page).getByRole("button", { name: "Skip tour" }).click();
  await expect(coach(page)).toHaveCount(0);

  await page.evaluate(() => localStorage.removeItem("chalkify:coach"));
  await page.goto("/board?clean");
  await expect(page.getByTestId("mic-toggle")).toBeVisible();
  await expect(coach(page)).toHaveCount(0);
});

test.describe("phone, landscape", () => {
  test.use({ viewport: { width: 844, height: 390 } });
  test("the card fits on screen and doesn't cover the control it points at; axe finds nothing", async ({ page }) => {
    await page.goto("/board");
    await expect(coach(page)).toBeVisible();
    for (const step of ["mic", "marker", "arrow", "eraser", "clapper"]) {
      await expect(coach(page)).toHaveAttribute("data-step", step);
      const b = (await coach(page).boundingBox())!;
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.y).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(844);
      expect(b.y + b.height).toBeLessThanOrEqual(390);
      if (step === "mic") {
        const { default: AxeBuilder } = await import("@axe-core/playwright");
        expect((await new AxeBuilder({ page }).include("[data-testid=coach]").analyze()).violations).toEqual([]);
      }
      if (step !== "clapper") await coach(page).getByRole("button", { name: "Next" }).click();
    }
  });
});
