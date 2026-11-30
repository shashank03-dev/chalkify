// The signed-in home (/start): talks first, a new talk from "New talk"; and on the board, the library's drawings
// dragged onto the board and their words fixed right on the drawing.
import { expect, test } from "./fixtures";
import { draw, fakeDeepgram, mockRoutes, plan, say } from "./harness";

test("home: no talks says how to start; New talk opens setup fresh; a talk opens its board; remove asks first", async ({ page }) => {
  await page.goto("/start");
  await expect(page.getByRole("heading", { name: "Talks" })).toBeVisible();
  await expect(page.getByText("No talks yet")).toBeVisible();
  await page.getByTestId("new-talk").click();
  await expect(page).toHaveURL("/start/new");
  await expect(page.getByTestId("drop-zone")).toBeVisible();

  // Something typed is a draft: home offers it back.
  await page.getByTestId("drop-text").fill("The water cycle for year 7");
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem("chalkify:setup") ?? "{}").pieces?.length ?? 0)).toBeGreaterThan(0);
  await page.getByRole("link", { name: "Your talks" }).click();
  await expect(page.getByText("Unfinished setup")).toBeVisible();
  // Named by what they typed, not "1 thing added".
  await expect(page.getByTestId("talks").getByText("The water cycle for year 7")).toBeVisible();
  await page.getByRole("link", { name: /Carry on/ }).click();
  await expect(page.getByTestId("drop-text")).toHaveValue("The water cycle for year 7");

  // A saved talk shows on home, opens its board, and is removed only after asking.
  // Its log's first topic is its own name: the card doesn't say it twice.
  const r = await page.request.put("/api/talks/t-home", { data: { title: "Volcanoes", kind: "lesson", keys: { "chalkify:roadmap:t-home": JSON.stringify({ title: "Volcanoes", items: [{ id: "r1", title: "Volcanoes", from: "added", state: "done" }, { id: "r2", title: "Magma", from: "added", state: "done" }] }) } } });
  expect(r.ok()).toBe(true);
  await page.goto("/start");
  const talks = page.getByTestId("talks");
  await expect(talks.getByRole("link", { name: "Open Volcanoes" })).toHaveAttribute("href", "/board?s=t-home");
  await expect(talks.getByRole("listitem").filter({ hasText: "Magma" }).getByText("Volcanoes", { exact: true })).toHaveCount(1);
  await talks.getByRole("button", { name: "Remove Volcanoes" }).click();
  await talks.getByRole("button", { name: "Keep it" }).click();
  await expect(talks.getByRole("link", { name: "Open Volcanoes" })).toBeVisible();
  await talks.getByRole("button", { name: "Remove Volcanoes" }).click();
  await talks.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(talks.getByRole("link", { name: "Open Volcanoes" })).toHaveCount(0);

  await page.getByRole("button", { name: /Recordings/ }).click();
  await expect(page.getByText("No recordings yet")).toBeVisible();
});

test("old board links on /start still go to the board", async ({ page }) => {
  await page.goto("/start?clean");
  await expect(page).toHaveURL(/\/board\?clean$/);
});

test("library: a drawing dragged onto the board lands where it is dropped; double-click its word to change it", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "HTML5 drag from the page is only driven reliably in Chromium");
  await page.goto("/board?s=lib-drag");
  await page.getByTestId("library-open").click();
  const tile = page.getByTestId("library-starters").getByRole("button", { name: "Plant cell" });
  await expect(tile.locator("svg")).toBeVisible();
  const view = page.viewportSize()!;
  // Playwright's synthetic HTML5 drag sometimes doesn't start on a busy machine: try the drag again, not the check.
  await expect(async () => {
    await tile.dragTo(page.locator(".tl-canvas"), { targetPosition: { x: view.width - 360, y: view.height / 2 } });
    await expect(page.getByTestId("library").getByRole("status")).toHaveText("Placed Plant cell", { timeout: 2000 });
  }).toPass({ timeout: 15_000 });
  await page.getByRole("button", { name: "Close the library" }).click();

  // The drawing's labels don't take pointer events themselves (the board under them does): click where they are.
  await page.locator('.tl-shape g[data-label="chloroplast"][font-size]:visible').first().dblclick({ force: true });
  await expect(page.locator(".canvas-words input").first()).toBeVisible();
  await expect(page.locator(".canvas-words input:focus")).toHaveValue("chloroplast");
  await page.keyboard.type("chloroplasts");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("canvas-words")).toHaveCount(0);
  await expect(page.locator('.tl-shape g[data-label="chloroplasts"]').first()).toBeAttached();

  // Escape leaves it as it was.
  await page.locator('.tl-shape g[data-label="nucleus"][font-size]:visible').first().dblclick({ force: true });
  await page.keyboard.type("zzz");
  await page.keyboard.press("Escape");
  await expect(page.locator('.tl-shape g[data-label="nucleus"]').first()).toBeAttached();
  await expect(page.locator('.tl-shape g[data-label="zzz"]')).toHaveCount(0);
});

test("the landing nav knows a signed-in person: their picture and Your talks, no Sign in", async ({ page }) => {
  await page.goto("/");
  const nav = page.getByRole("banner");
  await expect(nav.getByTestId("nav-open")).toHaveAttribute("href", "/start");
  await expect(nav.getByRole("link", { name: /: account$/ })).toHaveAttribute("href", "/account");
  await expect(nav.getByRole("link", { name: "Sign in" })).toHaveCount(0);
});

test("no prep: Start blank opens a fresh board; what the board draws is logged, saved and shown on home", async ({ page }) => {
  await fakeDeepgram(page);
  await mockRoutes(page, [plan(0.95, draw({ kind: "doodle", doodle: "volcano", title: "Volcano" }))]);
  await page.goto("/start");
  await page.getByTestId("start-blank").click();
  await expect(page).toHaveURL(/\/board\?s=[A-Za-z0-9_-]+$/);
  const id = new URL(page.url()).searchParams.get("s")!;
  // The mic on this board (startListening() would open a different one).
  await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
  await page.getByTestId("mic-toggle").click();
  await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "listening");
  await say(page, "Today we look at volcanoes.");
  await expect(page.getByTestId("activity")).toContainText("Drew");
  await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), `chalkify:log:${id}`)).toContain("Today we look at volcanoes.");
  // Saved to the account with the talk (the board saves every few seconds).
  await expect.poll(async () => (await (await page.request.get(`/api/talks/${id}`)).json().catch(() => ({}))).keys?.[`chalkify:log:${id}`] ?? "", { timeout: 15_000 }).toContain("volcanoes");

  await page.goto("/start");
  const card = page.getByTestId("talks").getByRole("listitem").filter({ hasText: "1 drawing" });
  await expect(card).toHaveCount(1);
  await card.getByRole("button", { name: "See log" }).click();
  const log = page.getByTestId("talk-log");
  await expect(log).toContainText("“Today we look at volcanoes.”");
  await page.keyboard.press("Escape");
  await expect(log).toBeHidden();
});
