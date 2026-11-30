// The drop zone before the board, lesson side, with the model mocked
// at /api/setup/*: type or drop anything and Go; real files read in the browser (a deck, a PDF, a zip bomb refused);
// a piece that doesn't belong warned about first; the plan reviewed and changed; Go while it is still thinking; the
// failure paths; a refresh; old links; keyboard, axe and phone width.
import { expect, test, type Page } from "./fixtures";
import { fakeDeepgram, mockRoutes, plan, say, type Ctx } from "./harness";
import { bomb, pdf, pptx } from "./files";


type Piece = { name: string; kind: string; text: string };
const roadmap = (titles: string[]) => ({ title: "The water cycle", plannedMin: 20, items: titles.map((t, i) => ({ id: `r${i + 1}`, title: t, from: "plan", state: "todo" })) });
const LESSON = (warnings: { name: string; why: string }[] = []) => ({
  kind: "lesson", title: "The water cycle", summary: "A lesson on the water cycle", warnings,
  lesson: { title: "The water cycle", audience: "Year 7", minutes: 20, roadmap: roadmap(["Evaporation", "Condensation", "Rain and snow"]), notes: { topic: "The water cycle", things: [{ label: "Sun", icon: "sun" }, { label: "Sea" }, { label: "Clouds" }], links: [{ from: "Sun", to: "Sea", verb: "heats" }], order: [], sources: [] } },
});

/** /api/setup/understand answered by `answer` (after `ms`); every request body kept. */
async function understand(page: Page, answer: (pieces: Piece[]) => { status?: number; json: unknown } = () => ({ json: LESSON() }), ms = 0) {
  const sent: Piece[][] = [];
  await page.route("**/api/setup/understand", async (r) => {
    const pieces = (r.request().postDataJSON() as { pieces: Piece[] }).pieces;
    sent.push(pieces);
    if (ms) await new Promise((ok) => setTimeout(ok, ms));
    const a = answer(pieces);
    return r.fulfill({ status: a.status ?? 200, json: a.json });
  });
  return sent;
}
const status = (page: Page) => page.getByTestId("drop-status");
const panelRows = (page: Page) => page.getByTestId("roadmap").getByRole("listitem");
const toBoard = (page: Page) => expect(page).toHaveURL(/\/board\?s=talk-/, { timeout: 20_000 }); // the dev server may still be compiling /board

test("type one line and Go: the lesson is understood, the plan can be reworded, and the board opens with it and with who is watching", async ({ page }) => {
  const sent = await understand(page);
  const decided: Ctx[] = [];
  await fakeDeepgram(page);
  await mockRoutes(page, [(ctx) => { decided.push(ctx); return plan(0); }]);
  await page.goto("/start/new");
  await expect(status(page)).toContainText("the board still draws as you talk");
  await page.getByTestId("drop-text").fill("I'll teach the water cycle to Year 7 next class, 20 minutes.");
  await expect(status(page)).toHaveText("Talk · The water cycle · 3 points · 3 drawings ready");
  expect(sent[0]).toEqual([{ name: "typed", kind: "typed", text: "I'll teach the water cycle to Year 7 next class, 20 minutes." }]);
  await page.getByTestId("review").locator("summary").click();
  await expect(page.getByTestId("lesson-things").getByRole("img", { name: "Sun, Sea, Clouds" })).toBeVisible();
  await page.getByRole("button", { name: "Reword Rain and snow" }).click();
  await page.getByTestId("setup-reword").fill("Precipitation");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Remove Condensation" }).click();
  await page.screenshot({ path: "test-results/setup-lesson-desktop.png", fullPage: true });
  await page.getByTestId("setup-open").click();
  await toBoard(page);
  await expect(panelRows(page)).toHaveCount(2);
  await expect(page.getByRole("listitem", { name: "To do: Precipitation" })).toBeVisible();
  await page.getByTestId("mic-toggle").click();
  await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "listening");
  await say(page, "The sun heats the sea.");
  await expect.poll(() => decided.length).toBe(1);
  expect(decided[0]!.notes).toContain("The water cycle: Sun [sun], Sea, Clouds");
  expect(decided[0]!.notes).toContain("audience: Year 7");
  // Back returns to setup with everything there.
  await page.goBack();
  await expect(page.getByTestId("drop-text")).toHaveValue(/water cycle/);
  await expect(status(page)).toHaveText("Talk · The water cycle · 2 points · 3 drawings ready"); // with their edits
});

test("drop a deck and a PDF: both read in the browser and sent as text; a piece that doesn't belong is warned about, and left out or kept", async ({ page }) => {
  let n = 0;
  const sent = await understand(page, () => ({ json: LESSON(n++ === 0 ? [{ name: "recipe.pdf", why: "a pasta recipe" }] : []) }));
  await page.goto("/start/new");
  await page.getByTestId("drop-files").setInputFiles([
    { name: "water.pptx", mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation", buffer: pptx(["Evaporation", "Condensation"], "Start with a puddle") },
    { name: "recipe.pdf", mimeType: "application/pdf", buffer: pdf("Boil the pasta for nine minutes") },
  ]);
  await expect(page.getByTestId("drop-pieces").getByRole("listitem")).toHaveCount(2);
  await expect(page.getByTestId("drop-warning")).toBeVisible();
  expect(sent[0]).toEqual([
    { name: "water.pptx", kind: "slides", text: "Slide 1: Evaporation\nNotes: Start with a puddle\n\nSlide 2: Condensation" },
    { name: "recipe.pdf", kind: "pdf", text: "Boil the pasta for nine minutes" },
  ]);
  await expect(page.getByTestId("drop-warning")).toContainText("“recipe.pdf” seems to be about a pasta recipe");
  await expect(page.getByTestId("drop-warning")).toContainText("mess up your talk");
  await page.screenshot({ path: "test-results/setup-warning.png" });
  await expect(page.getByTestId("warn-leave")).toBeFocused();
  await page.getByTestId("warn-leave").click();
  await expect(page.getByTestId("drop-warning")).toHaveCount(0);
  await expect(page.getByTestId("drop-pieces").getByRole("listitem")).toHaveCount(1);
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1]!.map((p) => p.name)).toEqual(["water.pptx"]); // read again without it
  // Kept anyway: the warning goes and the piece stays.
  n = 0;
  await page.getByTestId("drop-files").setInputFiles([{ name: "recipe.pdf", mimeType: "application/pdf", buffer: pdf("Boil the pasta for nine minutes") }]);
  await expect(page.getByTestId("drop-warning")).toBeVisible();
  await page.getByTestId("warn-keep").click();
  await expect(page.getByTestId("drop-warning")).toHaveCount(0);
  await expect(page.getByTestId("drop-pieces").getByRole("listitem")).toHaveCount(2);
});

test("a zip bomb, an old .ppt and an image are refused with the reason, and nothing is sent", async ({ page }) => {
  const sent = await understand(page);
  await page.goto("/start/new");
  await page.getByTestId("drop-files").setInputFiles([
    { name: "notes.zip", mimeType: "application/zip", buffer: bomb() },
    { name: "old.ppt", mimeType: "application/vnd.ms-powerpoint", buffer: Buffer.from("x") },
    { name: "photo.heic", mimeType: "image/heic", buffer: Buffer.from("x") },
  ]);
  const refused = page.getByTestId("drop-refused");
  await expect(refused).toContainText("notes.zip: looks like a zip bomb");
  await expect(refused).toContainText("old.ppt: save it as PPTX, DOCX or PDF and drop it again");
  await expect(refused).toContainText("photo.heic: this kind of file can't be read");
  await page.waitForTimeout(500);
  expect(sent).toHaveLength(0);
});

test("a change in words becomes small edits to the plan, and can be undone", async ({ page }) => {
  await understand(page);
  await page.route("**/api/setup/revise", (r) => {
    const body = r.request().postDataJSON() as { kind: string; lesson: { roadmap: ReturnType<typeof roadmap> } };
    expect(body.kind).toBe("lesson");
    return r.fulfill({ json: { lesson: { ...body.lesson, roadmap: { ...body.lesson.roadmap, items: [...body.lesson.roadmap.items, { id: "r4", title: "Collection", from: "plan", state: "todo" }] } }, applied: ["added Collection"] } });
  });
  await page.goto("/start/new");
  await page.getByTestId("drop-text").fill("Water cycle for Year 7");
  await expect(status(page)).toContainText("3 points");
  await page.getByTestId("review").locator("summary").click();
  await page.getByTestId("demo-feedback").fill("add a point on collection at the end");
  await page.getByTestId("demo-change").click();
  await expect(page.getByTestId("demo-note")).toHaveText("Changed: added Collection.");
  await expect(page.getByTestId("setup-roadmap").getByRole("listitem")).toHaveCount(4);
  await expect(status(page)).toContainText("4 points");
  await page.getByTestId("demo-undo").click();
  await expect(page.getByTestId("setup-roadmap").getByRole("listitem")).toHaveCount(3);
});

test("Go while it is still thinking: the board opens at once and finishes it there; the roadmap arrives in the panel", async ({ page }) => {
  const sent = await understand(page, () => ({ json: LESSON() }), 2500);
  await mockRoutes(page, []);
  await page.goto("/start/new");
  await page.getByTestId("drop-text").fill("Water cycle for Year 7");
  await expect(status(page)).toHaveText("Reading your talk…");
  await page.getByTestId("setup-open").click();
  await toBoard(page);
  await expect(page.getByTestId("roadmap-empty")).toBeVisible();
  await expect(panelRows(page)).toHaveCount(3, { timeout: 15_000 });
  expect(sent.at(-1)).toEqual([{ name: "typed", kind: "typed", text: "Water cycle for Year 7" }]);
});

test("Go right after typing, before the typing pause: the words still reach the board and its roadmap", async ({ page }) => {
  const sent = await understand(page);
  await mockRoutes(page, []);
  await page.goto("/start/new");
  await page.getByTestId("drop-text").fill("Water cycle for Year 7");
  await page.getByTestId("setup-open").click();
  await toBoard(page);
  await expect(panelRows(page)).toHaveCount(3, { timeout: 15_000 });
  expect(sent.at(-1)).toEqual([{ name: "typed", kind: "typed", text: "Water cycle for Year 7" }]);
});

test("the analysis failing says so with a retry; no AI says so; the board opens either way", async ({ page }) => {
  let fail = true;
  await understand(page, () => (fail ? { status: 502, json: { error: "analysis_failed" } } : { json: LESSON() }));
  await page.goto("/start/new");
  await page.getByTestId("drop-text").fill("Water cycle");
  await expect(status(page)).toContainText("Couldn't read it this time");
  fail = false;
  await page.getByTestId("drop-retry").click();
  await expect(status(page)).toContainText("Talk · The water cycle");
  await page.unroute("**/api/setup/understand");
  await understand(page, () => ({ status: 503, json: { error: "ai_not_configured" } }));
  await page.getByTestId("drop-text").fill("Forces");
  await expect(status(page)).toContainText("The AI isn't set up");
  await page.getByTestId("setup-open").click();
  await toBoard(page);
});

test("a refresh keeps what was dropped and what it understood", async ({ page }) => {
  await understand(page);
  await page.goto("/start/new");
  await page.getByTestId("drop-files").setInputFiles([{ name: "water.pptx", mimeType: "application/octet-stream", buffer: pptx(["Evaporation"]) }]);
  await expect(status(page)).toContainText("Talk · The water cycle");
  await page.reload();
  await expect(page.getByTestId("drop-pieces").getByRole("listitem")).toHaveText(["water.pptx"]);
  await expect(status(page)).toContainText("Talk · The water cycle");
});

test("Mic check (inside the review): what it heard and which point the line would cover; nothing is drawn", async ({ page }) => {
  await fakeDeepgram(page);
  await understand(page);
  await page.route("**/api/asr/token", (r) => r.fulfill({ json: { token: "t", expiresIn: 30 } }));
  await page.goto("/start/new");
  await page.getByTestId("drop-text").fill("Water cycle");
  await expect(status(page)).toContainText("Talk");
  await page.getByTestId("review").locator("summary").click();
  await page.getByTestId("mic-check").click();
  await expect(page.getByTestId("mic-check-status")).toHaveText("Listening…");
  await say(page, "First, evaporation from the sea.");
  await expect(page.getByTestId("mic-check-lines")).toContainText("Would cover: Evaporation");
});

test("old links: /?pack= and /?clean go to the board with the same query; /board on its own works as always", async ({ page }) => {
  await mockRoutes(page, []);
  await page.route("**/api/demo/pack**", (r) => r.fulfill({ status: 404, json: { error: "not_found", problems: ["no such pack"] } }));
  await page.goto("/?pack=chalkify&clean");
  await expect(page).toHaveURL(/\/board\?pack=chalkify&clean/, { timeout: 20_000 });
  await page.goto("/?clean");
  await expect(page).toHaveURL(/\/board\?clean/, { timeout: 20_000 });
  await page.goto("/board");
  await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
  await expect(page.getByTestId("roadmap-empty")).toBeVisible();
});

test("keyboard only: type, review, Go; axe finds nothing (page, review, warning); phone width never scrolls sideways", async ({ page, browserName }) => {
  await understand(page, () => ({ json: LESSON([{ name: "recipe.pdf", why: "a pasta recipe" }]) }));
  await page.goto("/start/new");
  await page.getByTestId("drop-text").focus();
  await page.keyboard.type("Water cycle for Year 7");
  await expect(status(page)).toContainText("Talk");
  const { default: AxeBuilder } = await import("@axe-core/playwright");
  // Not in Firefox: after axe has run there, Playwright's Firefox crashes the tab on the next heavy load (pdf.js, the
  // board), seen 2026-11-28; the same steps without axe pass. Axe checks the page, not the browser: Chrome and WebKit run it.
  const check = async () => browserName === "firefox" || expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  await check();
  // Safari (WebKit) moves Tab between text fields only unless the user turns on "Press Tab to highlight each item";
  // Option+Tab reaches every control, as it does for Safari users.
  const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
  await page.keyboard.press(tab); // Add files
  await page.keyboard.press(tab); // Go
  await expect(page.getByTestId("setup-open")).toBeFocused();
  await page.keyboard.press(tab); // the review
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("setup-roadmap")).toBeVisible();
  await check();
  await page.setViewportSize({ width: 375, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "test-results/setup-lesson-phone.png", fullPage: true });
  await page.getByTestId("drop-files").setInputFiles([{ name: "recipe.pdf", mimeType: "application/pdf", buffer: pdf("Pasta") }]);
  await expect(page.getByTestId("drop-warning")).toBeVisible();
  await check();
  await page.keyboard.press("Enter"); // "Leave it out" has the focus
  await expect(page.getByTestId("drop-warning")).toHaveCount(0);
  await page.getByTestId("setup-open").focus();
  await page.keyboard.press("Enter");
  await toBoard(page);
});

