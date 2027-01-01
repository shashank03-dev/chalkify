// No microphone, or a room where talking isn't possible: a line typed on the board, or the sample talk played, goes
// through the same path a spoken line does (the board decides and draws).
import { expect, test } from "./fixtures";
import { aiShapes, heading, mockRoutes, type Ctx } from "./harness";

test("a typed line is drawn like a spoken one, without the mic", async ({ page }) => {
  const decided: Ctx[] = [];
  await mockRoutes(page, [(ctx) => { decided.push(ctx); return heading("Card payments"); }]);
  await page.goto("/board");
  await page.getByRole("textbox", { name: "Type what you would say" }).fill("Today: how card payments work.");
  await page.keyboard.press("Enter");
  await expect.poll(() => aiShapes(page)).toHaveLength(1);
  expect(decided[0]!.fresh).toContain("how card payments work");
  await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "off");
});

test("Play sample talk says the sample's lines one after another, and the board draws them", async ({ page }) => {
  test.setTimeout(60_000);
  const decided: Ctx[] = [];
  await mockRoutes(page, [1, 2, 3, 4].map((n) => (ctx: Ctx) => { decided.push(ctx); return heading(`Line ${n}`); }));
  await page.goto("/board");
  await page.getByRole("button", { name: "Play sample talk" }).click();
  await expect.poll(() => aiShapes(page), { timeout: 30_000 }).toHaveLength(4);
  expect(decided[0]!.fresh).toContain("card payment");
});
