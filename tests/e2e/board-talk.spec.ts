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
