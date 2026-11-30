// What a person keeps follows them: a talk opened on one device (two browser contexts with separate storage) is
// saved to the account and opens on the other with its roadmap; home lists it and can remove it; another
// person signing in on the same browser sees none of it. Needs pnpm db:up.
import { gunzipSync } from "node:zlib";
import { expect, test, tourDone, type Browser } from "./fixtures";
import { person } from "./auth.setup";
import { aiShapes, draw, fakeDeepgram, mockRoutes, plan, say, startListening } from "./harness";

/** A "device": its own browser storage, signed in as `cookies`. */
async function device(browser: Browser, cookies: Awaited<ReturnType<typeof person>>["cookies"]) {
  const context = await browser.newContext({ storageState: { cookies, origins: tourDone(test.info().project.use.baseURL!) } });
  return { context, page: await context.newPage() };
}

const ROADMAP = { title: "The water cycle", items: [{ id: "r1", title: "Evaporation", from: "plan", state: "todo" }] };

test("a talk saved on one device opens on another with its roadmap; home lists it and can remove it", async ({ browser }) => {
  const p = await person({ email: `e2e-sync-${Date.now()}@chalkify.test`, name: "Sync" });
  const a = await device(browser, p.cookies);
  await a.page.addInitScript((r) => { if (!sessionStorage.getItem("chalkify:roadmap:tsync")) sessionStorage.setItem("chalkify:roadmap:tsync", JSON.stringify(r)); }, ROADMAP);
  const saved = a.page.waitForResponse((r) => r.url().endsWith("/api/talks/tsync") && r.request().method() === "PUT" && r.ok(), { timeout: 20_000 });
  await a.page.goto("/board?s=tsync");
  await expect(a.page.getByTestId("side-panel").getByRole("heading")).toHaveText("The water cycle");
  await saved;

  const b = await device(browser, p.cookies);
  await b.page.goto("/board?s=tsync");
  await expect(b.page.getByTestId("side-panel").getByRole("heading")).toHaveText("The water cycle");
  await expect(b.page.getByRole("listitem", { name: "To do: Evaporation" })).toBeVisible();

  // Home lists it (Account keeps settings and data only) and can remove it, asking first.
  await b.page.goto("/start");
  const card = b.page.getByTestId("talks").getByRole("listitem").filter({ hasText: "The water cycle" });
  await expect(card).toContainText("Talk");
  await card.getByRole("link", { name: "Open The water cycle" }).click();
  await expect(b.page).toHaveURL("/board?s=tsync");
  await b.page.goto("/start");
  await b.page.getByRole("button", { name: "Remove The water cycle" }).click();
  await b.page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await expect(b.page.getByText("No talks yet")).toBeVisible();
  await b.page.reload();
  await expect(b.page.getByText("No talks yet")).toBeVisible();
  await b.page.goto("/account");
  await expect(b.page.getByRole("heading", { name: "Your talks" })).toHaveCount(0);
  await expect(b.page.getByTestId("storage")).toContainText("MB of");
  await a.context.close();
  await b.context.close();
});

test("someone else signing in on the same browser sees none of the last person's talks", async ({ browser }) => {
  const first = await person({ email: `e2e-first-${Date.now()}@chalkify.test`, name: "First" });
  const second = await person({ email: `e2e-second-${Date.now()}@chalkify.test`, name: "Second" });
  const { context, page } = await device(browser, first.cookies);
  await page.goto("/board?s=tmine");
  await page.evaluate((r) => { sessionStorage.setItem("chalkify:roadmap:tmine", JSON.stringify(r)); localStorage.setItem("chalkify:pack:tmine", "{}"); }, ROADMAP);
  await context.clearCookies();
  await context.addCookies(second.cookies);
  await page.goto("/board?s=tmine");
  await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
  await expect(page.getByText("The water cycle")).toHaveCount(0);
  expect(await page.evaluate(() => [localStorage.getItem("chalkify:pack:tmine"), localStorage.getItem("chalkify:owner") !== null])).toEqual([null, true]);
  await context.close();
});

test("a talk's board drawn on one device opens on another; the newer board replaces an untouched older one", async ({ browser }) => {
  const p = await person({ email: `e2e-board-${Date.now()}@chalkify.test`, name: "Board" });
  type Ed = { createShape(s: object): void; getCurrentPageShapes(): { id: string }[] };
  const editorReady = (page: import("@playwright/test").Page) => page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
  const ids = (page: import("@playwright/test").Page) => page.evaluate(() => (window as unknown as { __chalkEditor: Ed }).__chalkEditor.getCurrentPageShapes().map((s) => s.id).sort());

  const a = await device(browser, p.cookies);
  await a.page.goto("/board?s=tboard");
  await editorReady(a.page);
  await a.page.evaluate(() => void (window as unknown as { __chalkEditor: Ed }).__chalkEditor.createShape({ id: "shape:fromA", type: "geo", x: 100, y: 100, props: { w: 120, h: 80 } }));
  await expect.poll(async () => { const r = await a.page.request.get("/api/board/doc/tboard"); return r.status() === 200 ? gunzipSync(await r.body()).toString().includes("shape:fromA") : false; }, { timeout: 20_000 }).toBe(true);

  const b = await device(browser, p.cookies);
  await b.page.goto("/board?s=tboard");
  await editorReady(b.page);
  await expect.poll(() => ids(b.page)).toEqual(["shape:fromA"]);

  // B draws more; A, untouched since it saved, takes B's newer board when it opens again.
  await b.page.evaluate(() => void (window as unknown as { __chalkEditor: Ed }).__chalkEditor.createShape({ id: "shape:fromB", type: "geo", x: 400, y: 100, props: { w: 120, h: 80 } }));
  const inAccount = async () => {
    const r = await b.page.request.get("/api/board/doc/tboard");
    return r.status() === 200 ? gunzipSync(await r.body()).toString().includes("shape:fromB") : false;
  };
  await expect.poll(inAccount, { timeout: 20_000 }).toBe(true);
  await a.page.reload();
  await editorReady(a.page);
  await expect.poll(() => ids(a.page)).toEqual(["shape:fromA", "shape:fromB"]);
  await a.context.close();
  await b.context.close();
});

test("a talk recorded on one device plays back on another, and the account lists and removes the recording", async ({ browser }) => {
  test.setTimeout(120_000);
  const p = await person({ email: `e2e-rec-${Date.now()}@chalkify.test`, name: "Rec" });
  const a = await device(browser, p.cookies);
  await a.page.addInitScript(() => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("chalkify:talk", "trec");
    sessionStorage.setItem("chalkify:roadmap:trec", JSON.stringify({ title: "Water", items: [{ id: "r1", title: "Evaporation", from: "plan", state: "todo" }] }));
    sessionStorage.setItem("seeded", "1");
  });
  await fakeDeepgram(a.page);
  await mockRoutes(a.page, [{ ...plan(0.95, draw({ kind: "doodle", doodle: "water-cycle", title: "Water rising" })), covers: ["r1"] }]);
  await startListening(a.page);
  await say(a.page, "The sun warms the sea and water rises.");
  await expect.poll(() => aiShapes(a.page)).toHaveLength(1);
  await a.page.waitForTimeout(1500);
  await a.page.getByTestId("mic-toggle").click(); // the last chunk is written, and sent behind it
  const localChunks = await a.page.evaluate(() => new Promise<number>((ok) => { const r = indexedDB.open("chalkify-playback", 1); r.onsuccess = () => { const q = r.result.transaction("chunks").objectStore("chunks").count(); q.onsuccess = () => ok(q.result); }; }));
  expect(localChunks).toBeGreaterThan(0);
  await expect.poll(async () => {
    const r = await a.page.request.get("/api/recordings/trec");
    return r.ok() ? ((await r.json()) as { chunks: unknown[] }).chunks.length : 0;
  }, { timeout: 20_000 }).toBe(localChunks);

  const b = await device(browser, p.cookies);
  await b.page.goto("/playback?s=trec");
  await expect(b.page.getByTestId("playback-board")).toBeVisible({ timeout: 20_000 });
  await expect(b.page.getByRole("button", { name: "Jump to Evaporation" })).toBeVisible();
  expect(await b.page.evaluate(() => new Promise<number>((ok) => { const r = indexedDB.open("chalkify-playback", 1); r.onsuccess = () => { const q = r.result.transaction("chunks").objectStore("chunks").count(); q.onsuccess = () => ok(q.result); }; r.onupgradeneeded = () => { r.result.createObjectStore("headers", { keyPath: "talk" }); r.result.createObjectStore("chunks", { keyPath: ["talk", "seg", "seq"] }).createIndex("talk", "talk"); }; }))).toBe(0); // played from the account, nothing copied here

  // Home's Recordings lists it with the storage used, and removes it after asking.
  await b.page.goto("/start");
  await b.page.getByRole("button", { name: /Recordings/ }).click();
  const row = b.page.getByTestId("recordings").getByRole("listitem");
  await expect(row).toHaveCount(1);
  await expect(b.page.getByTestId("storage")).toHaveText(/MB of 250 MB used/);
  await row.getByRole("button", { name: /^Remove the recording of/ }).click();
  await row.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await expect(b.page.getByText("No recordings yet")).toBeVisible();
  expect((await b.page.request.get("/api/recordings/trec")).status()).toBe(404);
  await a.context.close();
  await b.context.close();
});

test("the library: save a selection, place it again (here and on another device), update it, take it back, remove it; starters place too", async ({ browser }) => {
  const p = await person({ email: `e2e-lib-${Date.now()}@chalkify.test`, name: "Lib" });
  type Ed = { createShape(s: object): void; select(...ids: string[]): void; getCurrentPageShapes(): { id: string; type: string }[]; deleteShapes(ids: string[]): void };
  const ed = "(window as unknown as { __chalkEditor: Ed }).__chalkEditor";
  const count = (page: import("@playwright/test").Page) => page.evaluate(() => (window as unknown as { __chalkEditor: Ed }).__chalkEditor.getCurrentPageShapes().length);
  const a = await device(browser, p.cookies);
  await a.page.goto("/board");
  await a.page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
  await a.page.evaluate(() => { const e = (window as unknown as { __chalkEditor: Ed }).__chalkEditor; e.createShape({ id: "shape:pump", type: "geo", x: 0, y: 0, props: { w: 100, h: 60 } }); e.select("shape:pump"); });
  await a.page.getByTestId("library-open").click();
  const lib = a.page.getByTestId("library");
  await expect(lib.getByText("Select drawings on the board, then save them here to use again.")).toBeVisible();
  await lib.getByPlaceholder("Name").fill("Pump");
  await lib.getByRole("button", { name: "Save selection" }).click();
  await expect(lib.getByRole("status")).toHaveText("Saved Pump");
  const tile = lib.getByRole("button", { name: "Pump", exact: true });
  await expect(tile).toBeVisible();
  await expect(tile.locator("img")).toHaveAttribute("src", /^data:image\/svg\+xml/);
  await a.page.evaluate(() => (window as unknown as { __chalkEditor: Ed }).__chalkEditor.deleteShapes(["shape:pump"]));
  await tile.click();
  await expect.poll(() => count(a.page)).toBe(1);
  await expect(lib.getByRole("status")).toHaveText("Placed Pump");

  // Update it with a bigger selection, then take the update back.
  await a.page.evaluate(() => { const e = (window as unknown as { __chalkEditor: Ed }).__chalkEditor; e.createShape({ id: "shape:valve", type: "geo", x: 300, y: 0, props: { w: 60, h: 60 } }); e.select(...e.getCurrentPageShapes().map((s) => s.id)); });
  await lib.getByRole("listitem").filter({ hasText: "Pump" }).hover();
  await lib.getByRole("button", { name: "Update Pump with the selection" }).click();
  await expect(lib.getByRole("button", { name: "Take Pump back to its last version" })).toBeVisible();

  // Another device: the library is there; placing it gives the updated two shapes.
  const b = await device(browser, p.cookies);
  await b.page.goto("/board");
  await b.page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
  const before = await count(b.page);
  await b.page.getByTestId("library-open").click();
  await b.page.getByTestId("library").getByRole("button", { name: "Pump", exact: true }).click();
  await expect.poll(() => count(b.page)).toBe(before + 2);
  // Take it back on A; B now places the one-shape version.
  await lib.getByRole("listitem").filter({ hasText: "Pump" }).hover();
  await lib.getByRole("button", { name: "Take Pump back to its last version" }).click();
  await expect.poll(async () => (await (await b.page.request.get("/api/components")).json()).components[0].version).toBe(3);
  await b.page.keyboard.press("Escape");
  await b.page.getByTestId("library-open").click();
  await b.page.getByTestId("library").getByRole("button", { name: "Pump", exact: true }).click();
  await expect.poll(() => count(b.page)).toBe(before + 3);

  // A starter (the teaching set until they pick otherwise) places a library drawing.
  await b.page.getByTestId("library").getByRole("button", { name: "Water cycle" }).click();
  await expect.poll(() => count(b.page)).toBe(before + 4);
  await expect(b.page.getByTestId("library").getByRole("heading", { name: "For teaching" })).toBeVisible();

  // Remove it: gone on both.
  await lib.getByRole("listitem").filter({ hasText: "Pump" }).hover();
  await lib.getByRole("button", { name: "Remove Pump" }).click();
  await expect(tile).toHaveCount(0);
  expect((await (await b.page.request.get("/api/components")).json()).components).toEqual([]);
  // Escape closes it and gives focus back to its button.
  await a.page.keyboard.press("Escape");
  await expect(a.page.getByTestId("library")).toHaveCount(0);
  await expect(a.page.getByTestId("library-open")).toBeFocused();
  void ed;
  await a.context.close();
  await b.context.close();
});
