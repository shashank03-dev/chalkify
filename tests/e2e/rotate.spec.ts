// A phone held upright on the board is asked to turn sideways: Android locks landscape from one tap (and lets go when
// they leave the board), iPhone can't lock so it says how; a narrow desktop window is never asked.
import { expect, test, type Page } from "./fixtures";

const hint = (page: Page) => page.getByTestId("rotate-hint");
const ready = (page: Page) => page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);

test.describe("phone held upright", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("iPhone (no fullscreen, no lock): asks to turn it, with the Rotation Lock tip; turned, the board is there", async ({ page }) => {
    await page.addInitScript(() => { delete (Element.prototype as { requestFullscreen?: unknown }).requestFullscreen; });
    await page.goto("/board");
    await ready(page);
    await expect(hint(page)).toBeVisible();
    await expect(hint(page).getByRole("heading")).toHaveText("Turn your phone sideways");
    // The hand-drawn phone is really drawn: ink paths with a size.
    const phone = await hint(page).locator(".rotate-phone svg").boundingBox();
    expect(phone!.width).toBeGreaterThan(50);
    expect(await hint(page).locator(".rotate-phone svg path").count()).toBeGreaterThan(2);
    await expect(hint(page)).toContainText("Rotation Lock");
    await expect(page.getByTestId("rotate-lock")).toHaveCount(0);
    const { default: AxeBuilder } = await import("@axe-core/playwright");
    expect((await new AxeBuilder({ page }).include("[data-testid=rotate-hint]").analyze()).violations).toEqual([]);
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(hint(page)).toHaveCount(0);
    await expect(page.getByTestId("mic-toggle")).toBeVisible();
  });

  test("Android: one tap goes fullscreen and locks landscape; leaving the board lets go", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "Android phones run Chrome; this fakes Chrome's orientation lock");
    await page.addInitScript(() => {
      const w = window as unknown as { __calls: string[] };
      w.__calls = [];
      Element.prototype.requestFullscreen = async function () { w.__calls.push("fullscreen"); };
      Object.defineProperty(screen.orientation, "lock", { configurable: true, value: async (o: string) => { w.__calls.push(`lock:${o}`); } });
      Object.defineProperty(screen.orientation, "unlock", { configurable: true, value: () => { w.__calls.push("unlock"); } });
    });
    await page.goto("/board");
    await ready(page);
    await page.getByTestId("rotate-lock").click();
    // (In development React mounts twice, so an "unlock" may come first; production mounts once.)
    await expect.poll(() => page.evaluate(() => (window as unknown as { __calls: string[] }).__calls.filter((c) => c !== "unlock"))).toEqual(["fullscreen", "lock:landscape"]);
    await page.evaluate(() => { (window as unknown as { __calls: string[] }).__calls = []; });
    await page.setViewportSize({ width: 844, height: 390 }); // the phone turned
    await expect(hint(page)).toHaveCount(0);
    // Off the board (the strip's menu, an in-app move): upright again.
    await page.getByTestId("board-switcher").click();
    await page.getByRole("menuitem", { name: "Account" }).click();
    await expect(page).toHaveURL(/\/account/);
    expect(await page.evaluate(() => (window as unknown as { __calls: string[] }).__calls)).toEqual(["unlock"]);
  });

  test("a refused lock says so and keeps asking", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "Android phones run Chrome; this fakes Chrome's orientation lock");
    await page.addInitScript(() => {
      Element.prototype.requestFullscreen = async function () {};
      Object.defineProperty(screen.orientation, "lock", { configurable: true, value: async () => { throw new DOMException("no", "NotSupportedError"); } });
    });
    await page.goto("/board");
    await page.getByTestId("rotate-lock").click();
    await expect(hint(page).getByRole("alert")).toContainText("kept it upright");
    await expect(hint(page)).toBeVisible();
  });
});

test("a narrow desktop window (a mouse, not a phone) is never asked", async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 900 });
  await page.goto("/board");
  await ready(page);
  await expect(page.getByTestId("mic-toggle")).toBeVisible();
  await expect(hint(page)).toHaveCount(0);
});
