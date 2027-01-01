// The board as a judge first meets it: the talk's name from setup, the tour's last button, and a new board's requests.
import { expect, test } from "./fixtures";

const TALK = "board-talk-e2e";

test("a talk set up with a topic is named by it in the strip until the board has a name of its own", async ({ page }) => {
  await page.addInitScript((talk) => {
    sessionStorage.setItem("chalkify:talk", talk);
    sessionStorage.setItem(`chalkify:notes:${talk}`, JSON.stringify({ topic: "How card payments work", text: "Notes." }));
  }, TALK);
  await page.goto("/board");
  await expect(page.getByTestId("lesson-title")).toHaveText("How card payments work");
});

test("a new board shows that it is opening while the account is slow, and nothing it asks for is a 404", async ({ page }) => {
  const missing: string[] = [];
  page.on("response", (r) => { if (r.url().includes("/api/") && r.status() === 404) missing.push(`${r.status()} ${new URL(r.url()).pathname}`); });
  await page.route("**/api/board/doc/**", async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue(); });
  await page.goto(`/board?s=${TALK}-new-${Date.now()}`);
  await expect(page.getByTestId("page-loading")).toBeVisible();
  await expect(page.getByTestId("mic-toggle")).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(3000);
  expect(missing).toEqual([]); // a new talk has no recording yet: that is an empty answer, not a missing one
});

test("a talk opened from setup leaves no unfinished setup behind on the home page", async ({ page }) => {
  await page.goto("/start/new");
  await page.getByTestId("drop-text").fill("How card payments work");
  // A typing pause: setup takes the words in as the talk's first piece (the state a real person leaves).
  await page.waitForTimeout(2500);
  await page.getByTestId("setup-open").click();
  await page.waitForURL(/\/board\?s=/);
  await page.goto("/start");
  await expect(page.getByTestId("new-talk")).toBeVisible();
  await expect(page.getByText("Unfinished setup")).toHaveCount(0);
});
