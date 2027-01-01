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
