// The public site (/) and sign-in (/sign-in): the opening plays once per visit, the landing renders with no console
// errors, the menu pill opens its panel (lamp under the pointer, links lead to their sections) by click and keyboard
// and closes on Escape, an outside press or a pick, headings come in word by word as you scroll, lines in What it
// draws can be dragged or tapped to where the board puts them, Start free leads to sign-in (Back to home is at the
// top), the Google button says sign-in isn't switched on yet, the questions open one at a time, the chalkboard writes
// its line as you scroll (in WebGL chalk in Chrome), reduced motion shows every final state, the art files are served,
// axe finds nothing, and neither page scrolls sideways at phone width.
import { expect, test, type Page } from "./fixtures";

// The public site is seen signed out (signed in, /sign-in goes straight on to /start).
test.use({ storageState: { cookies: [], origins: [] } });

const errors = (page: Page) => {
  const list: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") list.push(m.text()); });
  page.on("pageerror", (e) => list.push(e.message));
  return list;
};
/** The opening plays once per visit; most tests are a second look, so it is already seen. */
const skipIntro = (page: Page) => page.addInitScript(() => { try { sessionStorage.setItem("chalkify:intro", "1"); } catch { /* none */ } });
const menuButton = (page: Page) => page.getByRole("button", { name: "Menu" });
const panel = (page: Page) => page.getByRole("banner").locator(".nav-panel");
const end = (page: Page) => page.locator('section[aria-labelledby="end-title"]');
const noSideScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
/** Scroll so `frac` of a pinned section's scroll has passed. */
const scrollThrough = (page: Page, selector: string, frac: number) =>
  page.locator(selector).evaluate((el: HTMLElement, f) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY + (el.offsetHeight - window.innerHeight) * f), frac);
async function axe(page: Page) {
  const { default: AxeBuilder } = await import("@axe-core/playwright");
  const r = await new AxeBuilder({ page }).analyze();
  return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

test("the opening plays on the first visit, gets out of the way, and is skipped for the rest of the visit", async ({ page }) => {
  await page.goto("/", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".s-intro")).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-intro", "seen", { timeout: 8_000 });
  await expect(page.locator(".s-intro")).toBeHidden();
  await page.reload({ waitUntil: "domcontentloaded" });
  expect(await page.evaluate(() => document.documentElement.dataset.intro)).toBe("seen");
  await expect(page.locator(".s-intro")).toBeHidden();
});

test("a slow phone never stares at a blank cover: it lifts itself by 1.2 s, and a script that comes later doesn't bring it back", async ({ page }) => {
  // The page's scripts arrive 3 s late, as on a slow phone.
  await page.route("**/_next/static/chunks/*.js", async (r) => { await new Promise((ok) => setTimeout(ok, 3000)); await r.continue(); });
  await page.goto("/", { waitUntil: "commit" });
  await expect(page.locator(".s-intro")).toBeHidden({ timeout: 2_500 });
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-intro", "seen", { timeout: 15_000 });
  await expect(page.locator(".s-intro")).toBeHidden();
});

test("the landing renders every section with no console errors, in chalk", async ({ page }) => {
  const seen = errors(page);
  await skipIntro(page);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "You talk. The board draws." })).toBeVisible();
  for (const name of ["Just talk, it does the rest.", "It draws what you mean.", "Before your first talk.", "Your next talk, drawn live."]) {
    await expect(page.getByRole("heading", { name })).toBeAttached();
  }
  await expect(page.locator('[data-actor="mic"] img[src="/art/char-mic.svg"]')).toBeVisible();
  for (const s of await page.locator("#top .s-sticker").all()) await expect(s).toBeVisible();
  // The whole page draws with a chalk cursor; links and buttons get the pressed chalk.
  expect(await page.locator("[data-site]").first().evaluate((el) => getComputedStyle(el).cursor)).toMatch(/^url\("data:image\/svg\+xml/);
  expect(await page.getByRole("link", { name: "Watch it draw" }).evaluate((el) => getComputedStyle(el).cursor)).toMatch(/^url\(.*pointer$/);
  expect(seen).toEqual([]);
});

test("on a wide screen the Menu pill opens a panel: a lamp follows the pointer, a link scrolls to its section", async ({ page }) => {
  await skipIntro(page);
  await page.goto("/");
  await expect(menuButton(page)).toBeVisible();
  await expect(menuButton(page)).toHaveAttribute("aria-expanded", "false");
  await expect(panel(page)).toHaveAttribute("inert", "");
  await menuButton(page).click();
  await expect(panel(page)).not.toHaveAttribute("inert", "");
  const links = panel(page).getByRole("navigation", { name: "Site" }).getByRole("link");
  await expect(links).toHaveText([/How it works/, /What it draws/, /Questions/, /Sign in/]);
  const questions = panel(page).locator('a[href="#faq"]'); // by CSS: a closed panel is inert, out of the role tree
  await questions.hover();
  await expect(page.locator(".nav-lamp")).toHaveAttribute("data-on", "");
  await questions.click();
  await expect(menuButton(page)).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("heading", { name: "Before your first talk." })).toBeInViewport();
  await expect(questions).toHaveAttribute("aria-current", "true");
  // The pill's chip rolls to the section being read.
  await expect(page.locator(".nav-chip-text:not(.nav-chip-out)")).toHaveText("Questions");
});

test("keyboard focus shows the indigo ring and keeps each control's own shape; Enter opens the menu, Escape closes it", async ({ page, browserName }) => {
  await skipIntro(page);
  await page.goto("/");
  await page.getByRole("banner").getByRole("link", { name: "Chalkify home" }).focus();
  await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab"); // Safari tabs to links with Option
  await expect(menuButton(page)).toBeFocused();
  await expect(menuButton(page)).toHaveCSS("border-radius", "999px");
  await expect(menuButton(page)).toHaveCSS("box-shadow", /rgba\(59, 63, 216, 0\.6\) 0px 0px 0px 4px/);
  await page.keyboard.press("Enter");
  await expect(menuButton(page)).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Escape");
  await expect(menuButton(page)).toHaveAttribute("aria-expanded", "false");
  await expect(menuButton(page)).toBeFocused();
});

test("a section heading's words come in from off the left as you scroll, and settle in place", async ({ page }) => {
  await skipIntro(page);
  await page.goto("/");
  const words = page.locator("#draws-title [data-rise-word]");
  await expect(words).toHaveCount(6); // It, draws, what, you, mean, "."
  await expect(words.last()).toHaveText(".");
  const box = () => words.first().evaluate((el) => { const r = el.getBoundingClientRect(); return { x: r.right, o: Number(getComputedStyle(el).opacity) }; });
  await expect.poll(async () => (await box()).x).toBeLessThan(0); // still off screen, to the left (once hydrated)
  await page.locator("#draws").evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 40));
  await expect.poll(async () => (await box()).o).toBe(1);
  await expect.poll(async () => (await box()).x).toBeGreaterThan(0);
  await expect(page.getByRole("heading", { name: "It draws what you mean." })).toBeAttached();
});

test("What it draws: a line dragged to the wrong lane goes where the board puts it, and says why; a tap sorts one", async ({ page }) => {
  await skipIntro(page);
  await page.goto("/");
  const tile = page.locator(".bento-aud");
  await tile.scrollIntoViewIfNeeded();
  const draw = tile.locator('.bento-lane[data-k="draw"]'), skip = tile.locator('.bento-lane[data-k="skip"]');
  await tile.getByRole("button", { name: /Can you hear me at the back/ }).dragTo(draw);
  await expect(skip.getByRole("button", { name: /Can you hear me at the back/ })).toBeVisible();
  await expect(tile.getByText("That's an aside, so it stays off the board.")).toBeVisible();
  await tile.getByRole("button", { name: /Draw the heart/ }).click();
  await expect(draw.getByRole("button", { name: /Draw the heart/ })).toBeVisible();
  await tile.getByRole("button", { name: /Blood leaves through the aorta/ }).click();
  await expect(draw.getByRole("button")).toHaveCount(2);
  await tile.getByRole("button", { name: "Again" }).click();
  await expect(draw.getByRole("button")).toHaveCount(0);
  await expect(skip.getByRole("button")).toHaveCount(0);
});

test("picking a step in How it works scrolls the story to that step", async ({ page }) => {
  const seen = errors(page);
  await skipIntro(page);
  await page.goto("/");
  await scrollThrough(page, "#how", 0);
  const steps = page.locator("#how [data-step]");
  await expect(steps.nth(0)).toHaveAttribute("data-on", "");
  const before = await page.evaluate(() => window.scrollY);
  await steps.nth(3).click();
  await expect(steps.nth(3)).toHaveAttribute("data-on", "");
  await expect(steps.nth(0)).not.toHaveAttribute("data-on", "");
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(before);
  expect(seen).toEqual([]);
});

test("What it draws switches between a lesson, a meeting and a showcase, by click and by arrow keys (wrapping)", async ({ page }) => {
  await skipIntro(page);
  await page.goto("/");
  const kind = page.getByRole("radiogroup", { name: "Show a drawing for" });
  const lesson = kind.getByRole("radio", { name: "Lesson" }), meeting = kind.getByRole("radio", { name: "Meeting" }), demo = kind.getByRole("radio", { name: "Showcase" });
  await expect(lesson).toHaveAttribute("aria-checked", "true");
  await demo.click();
  await expect(demo).toHaveAttribute("aria-checked", "true");
  await expect(lesson).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("ArrowLeft");
  await expect(meeting).toHaveAttribute("aria-checked", "true");
  await expect(meeting).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(lesson).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(demo).toHaveAttribute("aria-checked", "true"); // wraps
  // The ink thumb sits under the pick.
  const pick = (await demo.boundingBox())!;
  await expect.poll(async () => Math.abs((await kind.locator(".bento-thumb").boundingBox())!.x - pick.x)).toBeLessThan(2);
  await expect(page.locator("#top")).toContainText("For classes, meetings, pitches and explainers");
});

test("the questions open one at a time; a closed answer is hidden until found", async ({ page }) => {
  await skipIntro(page);
  await page.goto("/");
  const qs = page.locator("#faq h3 button");
  const answer = async (i: number) => page.locator(`[id="${await qs.nth(i).getAttribute("aria-controls")}"]`);
  await expect(qs.nth(0)).toHaveAttribute("aria-expanded", "true");
  await expect(await answer(0)).toBeVisible();
  await expect(await answer(2)).toHaveAttribute("hidden", "until-found");
  await qs.nth(2).click();
  await expect(qs.nth(2)).toHaveAttribute("aria-expanded", "true");
  await expect(qs.nth(0)).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("region", { name: "What if it draws something wrong?" })).toContainText("press Z");
  await expect(page.locator(".s-qa").nth(2).locator(".qa-word").last()).toHaveCSS("opacity", "1"); // its words popped in
  await expect(await answer(0)).toHaveAttribute("hidden", "until-found");
  await qs.nth(2).click();
  await expect(qs.nth(2)).toHaveAttribute("aria-expanded", "false");
  await expect(await answer(2)).toHaveAttribute("hidden", "until-found");
});

test("scrolling through the chalkboard writes the line in chalk, then brings up the buttons; scrolling back takes it off", async ({ page, browserName }) => {
  await skipIntro(page);
  await page.goto("/");
  const cta = end(page).locator("[data-cta]");
  const written = () => end(page).evaluate((el) => Number(el.dataset.write));
  await scrollThrough(page, 'section[aria-labelledby="end-title"]', 0.3);
  await expect.poll(written).toBeGreaterThan(0.05);
  expect(await written()).toBeLessThan(0.95);
  await expect(cta).toHaveAttribute("inert", "");
  if (browserName === "chromium") await expect(end(page).locator(".end-slate")).toHaveAttribute("data-chalk", "gl");
  await scrollThrough(page, 'section[aria-labelledby="end-title"]', 1);
  await expect.poll(written).toBe(1);
  await expect(cta).toHaveCSS("opacity", "1");
  await expect(cta).not.toHaveAttribute("inert", "");
  await expect(end(page).getByRole("link", { name: "Start free" })).toBeVisible();
  await scrollThrough(page, 'section[aria-labelledby="end-title"]', 0);
  await expect.poll(written).toBe(0);
});

test("Start free leads to sign-in; Back to home is at the top; Continue with Google says sign-in isn't switched on yet", async ({ page }) => {
  const seen = errors(page);
  // This server has no Google keys: Better Auth answers 404 PROVIDER_NOT_FOUND (stubbed so the test holds when it does).
  await page.route("**/api/auth/sign-in/social", (r) => r.fulfill({ status: 404, json: { code: "PROVIDER_NOT_FOUND", message: "Provider not found" } }));
  await skipIntro(page);
  await page.goto("/");
  await page.getByRole("banner").getByRole("link", { name: "Start free" }).click();
  await expect(page).toHaveURL(/\/sign-in$/, { timeout: 20_000 });
  const title = page.getByRole("heading", { level: 1, name: "Sign in to Chalkify" });
  await expect(title).toBeVisible();
  const back = page.getByRole("link", { name: "Back to home" });
  expect((await back.boundingBox())!.y).toBeLessThan((await title.boundingBox())!.y);
  await page.getByTestId("google-sign-in").click();
  await expect(page.getByRole("status")).toHaveText("Sign-in isn't switched on yet.");
  await expect(page.getByTestId("google-sign-in")).toHaveText("Continue with Google");
  await back.click();
  await expect(page).toHaveURL(/\/$/);
  // The 404 above is the one console line the stub causes; nothing else may fail.
  expect(seen.filter((e) => !/404/.test(e))).toEqual([]);
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });
  test("no opening; the story and the chalkboard show their final state; transitions land at once", async ({ page }) => {
    await page.goto("/");
    expect(await page.evaluate(() => document.documentElement.dataset.intro)).toBe("seen");
    await expect(page.locator(".s-intro")).toBeHidden();
    const how = page.locator("#how");
    await expect(how.locator("[data-caption]")).toHaveText("That's the water cycle.");
    await expect(how.locator("[data-took]")).toHaveAttribute("data-on", "");
    await expect(how.locator("[data-mp4]")).toHaveAttribute("data-on", "");
    expect((await how.boundingBox())!.height).toBeLessThan(page.viewportSize()!.height * 2);
    await end(page).scrollIntoViewIfNeeded();
    expect(await end(page).evaluate((el) => el.dataset.write)).toBe("1.000");
    await expect(end(page).locator("[data-cta]")).toHaveCSS("opacity", "1");
    await expect(end(page).locator("[data-cta]")).not.toHaveAttribute("inert", "");
    await expect(page.getByRole("link", { name: "Watch it draw" })).toHaveCSS("transition-duration", "0s");
  });
});

test("the art is served as cached SVG files; an unknown name is a 404", async ({ request }) => {
  const ok = await request.get("/art/char-mic.svg");
  expect(ok.status()).toBe(200);
  expect(ok.headers()["content-type"]).toContain("image/svg+xml");
  expect(ok.headers()["cache-control"]).toContain("immutable");
  expect(await ok.text()).toMatch(/^<svg[\s\S]*<\/svg>$/);
  for (const n of ["draw-lesson", "draw-heading", "draw-water"]) expect((await request.get(`/art/${n}.svg`)).status(), n).toBe(200);
  expect((await request.get("/art/nope.svg")).status()).toBe(404);
});

test("axe finds nothing on the landing or on sign-in", async ({ page }) => {
  await skipIntro(page);
  await page.goto("/");
  await expect(page.locator('#how [data-step="0"] .cast-more')).toHaveCSS("opacity", "1"); // the first step's card opens
  expect(await axe(page)).toEqual([]);
  await page.goto("/sign-in");
  expect(await axe(page)).toEqual([]);
});

test.describe("phone width", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("the menu opens by tap and keyboard; Escape, a press outside or picking a link closes it", async ({ page }) => {
    await skipIntro(page);
    await page.goto("/");
    await expect(menuButton(page)).toHaveAttribute("aria-expanded", "false");
    await expect(panel(page)).toHaveAttribute("inert", "");

    await menuButton(page).click();
    await expect(menuButton(page)).toHaveAttribute("aria-expanded", "true");
    await expect(panel(page)).not.toHaveAttribute("inert", "");
    await expect(panel(page).getByRole("navigation").getByRole("link")).toHaveText([/How it works/, /What it draws/, /Questions/, /Sign in/]);
    await page.mouse.move(8, 690);
    await page.mouse.down();
    await page.mouse.up();
    await expect(menuButton(page)).toHaveAttribute("aria-expanded", "false");

    await menuButton(page).focus();
    await page.keyboard.press("Enter");
    await expect(menuButton(page)).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(menuButton(page)).toHaveAttribute("aria-expanded", "false");
    await expect(menuButton(page)).toBeFocused();

    await menuButton(page).click();
    await expect(panel(page)).toHaveCSS("opacity", "1"); // axe blends colours through a fade that is still running
    await expect(panel(page).locator("li").last()).toHaveCSS("opacity", "1");
    expect(await axe(page)).toEqual([]);
    await panel(page).getByRole("link", { name: /Questions/ }).click();
    await expect(menuButton(page)).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("heading", { name: "Before your first talk." })).toBeInViewport();
  });

  test("the nav is one row: logo, Start free and Menu side by side, nothing floating over the page; smaller phones keep it in the menu", async ({ page }) => {
    await skipIntro(page);
    await page.goto("/");
    const row = page.locator("header > div");
    const start = page.locator("header .nav-island").getByRole("link", { name: "Start free" });
    await expect(start).toBeVisible();
    const [r, s, m] = await Promise.all([row.boundingBox(), start.boundingBox(), menuButton(page).boundingBox()]);
    expect(s!.y + s!.height).toBeLessThanOrEqual(r!.y + r!.height + 1); // inside the bar, not a second row below it
    expect(s!.x + s!.width).toBeLessThanOrEqual(m!.x); // left of Menu
    expect(await row.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
    await page.setViewportSize({ width: 360, height: 760 });
    await expect(start).toBeHidden();
    await menuButton(page).click();
    await expect(panel(page).getByRole("link", { name: "Start free" })).toBeVisible();
  });

  test("neither page scrolls sideways; the floating stickers wait for a wide screen; sign-in skips the picture", async ({ page }) => {
    await skipIntro(page);
    await page.goto("/");
    expect(await noSideScroll(page)).toBe(true);
    await expect(page.locator("#top .s-sticker")).toHaveCount(3);
    for (const s of await page.locator("#top .s-sticker").all()) await expect(s).toBeHidden();
    await scrollThrough(page, "#how", 1);
    expect(await noSideScroll(page)).toBe(true);
    await page.goto("/sign-in");
    expect(await noSideScroll(page)).toBe(true);
    await expect(page.getByTestId("google-sign-in")).toBeVisible();
    await expect(page.locator("aside")).toBeHidden();
  });
});
