// Sharing a talk: the owner makes a link on home; anyone with it (signed out, another browser) watches that talk's
// board and recording, read-only, never indexed; Stop sharing kills it; another talk is never reachable through it.
import { expect, test } from "./fixtures";
import { aiShapes, draw, fakeDeepgram, mockRoutes, plan, say, startListening } from "./harness";

test("share a recorded talk; a signed-out viewer watches its board and the talk; stopping kills the link", async ({ page, browser, baseURL }) => {
  // A talk with a drawing and a recording, saved to the account.
  await page.addInitScript(() => { if (!sessionStorage.getItem("chalkify:talk")) sessionStorage.setItem("chalkify:talk", "tshare"); });
  await fakeDeepgram(page);
  await mockRoutes(page, [plan(0.95, draw({ kind: "doodle", doodle: "water-cycle", title: "Water rising" }))]);
  await startListening(page);
  await say(page, "The sun warms the sea and water rises.");
  await expect.poll(() => aiShapes(page)).toHaveLength(1);
  await page.waitForTimeout(1500);
  await page.getByTestId("mic-toggle").click();
  await expect.poll(async () => (await page.request.get("/api/recordings/tshare")).ok(), { timeout: 20_000 }).toBe(true);
  await expect.poll(async () => (await page.request.get("/api/board/doc/tshare")).status(), { timeout: 20_000 }).toBe(200);

  // Its title and a log line (said words a viewer must never see), set once the board is closed.
  await page.goto("/start");
  await page.request.put("/api/talks/tshare", { data: { title: "The water cycle", kind: "lesson", keys: { "chalkify:log:tshare": JSON.stringify([{ at: 1, said: "private words", drew: ["Water rising"] }]) } } });
  // Home: Share → Create link.
  await page.reload();
  await page.getByRole("button", { name: "Share The water cycle" }).click();
  const dialog = page.getByTestId("share-dialog");
  await expect(dialog).toContainText("Anyone with the link");
  await dialog.getByRole("button", { name: "Create link" }).click();
  const link = await dialog.getByTestId("share-link").inputValue();
  expect(link).toMatch(new RegExp(`^${baseURL}/s/[A-Za-z0-9_-]{22}$`));
  const token = link.split("/s/")[1]!;

  // A viewer: signed out, another browser.
  const viewer = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const v = await viewer.newPage();
  const res = await v.goto(link);
  expect(res!.headers()["x-robots-tag"]).toBe("noindex, nofollow");
  await expect(v.getByRole("heading", { level: 1 })).toHaveText("The water cycle");
  await expect(v.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(v.getByTestId("shared-board").locator(".tl-shape")).not.toHaveCount(0, { timeout: 15_000 });
  await expect(v.getByTestId("shared-playback").getByTestId("playback-board")).toBeVisible({ timeout: 20_000 });
  await expect(v.getByTestId("playback-download")).toHaveCount(0);
  await expect(v.getByText("private words")).toHaveCount(0);
  await expect(v.getByRole("link", { name: "Try it free" }).first()).toHaveAttribute("href", "/");
  // Only this talk through this token; the owner's own API stays closed to the viewer.
  expect((await v.request.get(`/api/s/${token}/log`)).status()).toBe(404);
  expect((await v.request.get("/api/board/doc/tshare")).status()).toBe(401);
  const { default: AxeBuilder } = await import("@axe-core/playwright");
  expect((await new AxeBuilder({ page: v }).exclude(".tl-container").analyze()).violations.map((x) => x.id)).toEqual([]);

  // Stop sharing: the link is dead at once, with a plain page that says so.
  await dialog.getByRole("button", { name: "Stop sharing" }).click();
  await expect(dialog.getByRole("status")).toHaveText("Stopped. That link no longer works.");
  await expect(dialog.getByRole("button", { name: "Create link" })).toBeVisible();
  const dead = await v.goto(link);
  expect(dead!.status()).toBe(404);
  await expect(v.getByRole("heading", { level: 1 })).toHaveText("This link doesn't work anymore.");
  expect((await v.request.get(`/api/s/${token}/board`)).status()).toBe(404);
  await viewer.close();
});

test("a made-up link is a plain 404; the share API needs the owner", async ({ page, browser }) => {
  const anon = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const a = await anon.newPage();
  expect((await a.goto("/s/AAAAAAAAAAAAAAAAAAAAAA"))!.status()).toBe(404);
  expect((await a.request.post("/api/shares/tshare")).status()).toBe(401);
  await anon.close();
  expect((await page.request.post("/api/shares/never-made")).status()).toBe(404);
});
