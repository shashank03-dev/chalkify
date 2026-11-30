// The drop zone for a product demo (session-setup skill, Shashank's design 2026-11-28), with the model mocked at
// /api/setup/* (the inline pack check is the real server): the brief in their brand colours, its pictures, the
// change loop (3 rounds and an undo), an unconfirmed inference left out, a brief over 24 KB refused with the reason,
// a broken pack refused by the server, aliases from the Mic check, the board running on the brief, the drawn-live log
// offered after the talk, and a piece that doesn't fit the product warned about.
import { expect, test, type Page } from "./fixtures";
import { aiShapes, draw, fakeDeepgram, mockRoutes, plan, say, type Ctx } from "./harness";
import { applyEdits, draftToPack, type DemoForm } from "../../src/setup/demo";
import { pdf } from "./files";


const form: DemoForm = { product: "Chalkify", oneLiner: "A whiteboard that draws what you say", audience: "Developers", minutes: "5", script: "", url: "" };
const DRAFT = {
  groups: [{ id: "room", label: "In the room" }, { id: "cloud", label: "Cloud services" }],
  parts: [
    { id: "browser", label: "Browser", picture: "browser", group: "room", source: "script", inferred: false },
    { id: "deepgram", label: "Deepgram", picture: "mic", group: "cloud", source: "script", inferred: false },
    { id: "server", label: "App server", picture: "server", source: "script", inferred: false },
    { id: "gemini", label: "Gemini", picture: "chip", group: "cloud", source: "script", inferred: false },
    { id: "cache", label: "Cache", picture: "database", source: "script", inferred: true },
  ],
  links: [{ from: "browser", to: "deepgram", inferred: false }, { from: "server", to: "gemini", inferred: false }],
  topics: [{ title: "How it listens", cues: ["it listens"], kind: "system" }, { title: "How it draws", cues: ["it draws"], kind: "system" }],
};
const drafted = draftToPack(DRAFT, form);
const brand = [{ from: "logo", input: "#FFD400", use: "#8A7200", verdict: "adjusted" }, { from: "css", input: "#111111", use: "#3B3FD8", verdict: "replaced" }];
const DEMO = (more: object = {}) => ({ kind: "demo", title: "Chalkify", summary: "A demo of Chalkify", warnings: [], demo: { pack: drafted.pack, pending: drafted.pending }, brand, ...more });

async function understood(page: Page, answer: () => unknown = () => DEMO()) {
  await page.route("**/api/setup/understand", (r) => r.fulfill({ json: answer() }));
}
async function typeScript(page: Page) {
  await page.goto("/start/new");
  await page.getByTestId("drop-text").fill("Chalkify demo for developers. The browser streams your voice to Deepgram. The app server asks Gemini what to draw. chalkify.app");
  await expect(page.getByTestId("drop-status")).toHaveText("Product demo · Chalkify · 4 parts ready");
  await expect(page.getByTestId("drop-pieces").getByRole("listitem")).toHaveText(["chalkify.app"]); // the site it will read
}
const openReview = (page: Page) => page.getByTestId("review").locator("summary").click();

test("the brief in their brand colours; a 3-round change loop with an undo; an inference left out; the board runs on it", async ({ page }) => {
  await fakeDeepgram(page);
  const edits = [
    { ops: [{ op: "add_part", id: "db", label: "Database", picture: "database" }] },
    { ops: [{ op: "rename_part", id: "server", label: "API server" }] },
    { ops: [{ op: "change_picture", id: "gemini", picture: "brain" }] },
  ];
  await understood(page);
  await page.route("**/api/setup/revise", (r) => r.fulfill({ json: applyEdits((r.request().postDataJSON() as { pack: typeof drafted.pack }).pack, edits.shift()) }));
  const sent: Ctx[] = [];
  await mockRoutes(page, [(ctx) => { sent.push(ctx); return plan(0.95, draw({ kind: "diagram", title: "How it works", nodes: [{ id: "browser", label: "Browser", icon: "browser" }], edges: [] })); }]);
  await typeScript(page);
  await openReview(page);
  await expect(page.getByTestId("demo-brand")).toContainText("#FFD400 from your logo: #8A7200 on the board, so it reads on white");
  await expect(page.getByTestId("demo-brand")).toContainText("#111111 from your site: too grey for the board, house indigo instead");
  await expect(page.getByTestId("demo-pictures").getByRole("listitem")).toHaveCount(4);
  await expect(page.getByTestId("demo-pending")).toContainText("Cache");
  for (const words of ["add a database", "call the server API server", "show Gemini as a brain"]) {
    await page.getByTestId("demo-feedback").fill(words);
    await page.getByTestId("demo-change").click();
    await expect(page.getByTestId("demo-note")).toContainText("Changed:");
  }
  await expect(page.getByTestId("demo-pictures").getByRole("listitem")).toHaveCount(5);
  await expect(page.getByTestId("demo-pictures").getByRole("img", { name: "API server" }).first()).toBeVisible();
  await page.getByTestId("demo-undo").click(); // the brain goes back to the chip
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: "test-results/setup-demo-desktop.png", fullPage: true });
  await page.getByTestId("setup-open").click();
  await expect(page).toHaveURL(/\/board\?s=talk-/, { timeout: 20_000 }); // the dev server may still be compiling /board
  await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
  await expect(page.getByTestId("mic-pill")).toContainText("Demo: Chalkify");
  await expect(page.getByTestId("side-panel")).toHaveCount(0); // a demo shows no roadmap panel
  await page.getByTestId("mic-toggle").click();
  await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "listening");
  await say(page, "The browser streams your voice.");
  await expect.poll(() => sent.length).toBe(1);
  const inline = sent[0]!.inlinePack as { system: { parts: { id: string; picture: string }[] } };
  expect(inline.system.parts.map((p) => p.id)).toEqual(["browser", "deepgram", "server", "gemini", "db"]);
  expect(inline.system.parts.find((p) => p.id === "gemini")!.picture).toBe("chip"); // the undone change stayed undone
  expect(inline.system.parts.some((p) => p.id === "cache")).toBe(false); // never confirmed: left out
  expect(sent[0]!.pack).toBeUndefined();
});

test("a piece that doesn't fit the product is warned about in demo words", async ({ page }) => {
  await understood(page, () => DEMO({ warnings: [{ name: "holiday.pdf", why: "a beach holiday" }] }));
  await page.goto("/start/new");
  await page.getByTestId("drop-files").setInputFiles([{ name: "holiday.pdf", mimeType: "application/pdf", buffer: pdf("Beach days") }]);
  await expect(page.getByTestId("drop-warning")).toContainText("“holiday.pdf” seems to be about a beach holiday, not your product");
  await expect(page.getByTestId("drop-warning")).toContainText("can mess up your demo");
  await page.keyboard.press("Escape"); // Escape keeps it
  await expect(page.getByTestId("drop-warning")).toHaveCount(0);
});

test("a brief over 24 KB is refused with the reason, and the board opens without it", async ({ page }) => {
  await understood(page, () => DEMO({ demo: { pack: drafted.pack, pending: [], problems: ["the pack is 31 KB; a pack made in setup can be at most 24 KB (remove parts or sketches)"] } }));
  await mockRoutes(page, []);
  await typeScript(page);
  await openReview(page);
  await expect(page.getByTestId("demo-problems")).toContainText("at most 24 KB");
});

test("a pack failing checkPack is refused by the server with the reason; the board runs without it", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("chalkify:pack:talk-bad", JSON.stringify({ schema: 1, product: { name: "Broken" } }));
  });
  await mockRoutes(page, []);
  await page.goto("/board?s=talk-bad");
  await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
  await expect(page.getByTestId("mic-pill")).toContainText("Demo pack didn’t load");
});

test("Mic check: a misheard name becomes an alias with one click", async ({ page }) => {
  await fakeDeepgram(page);
  await understood(page);
  await page.route("**/api/asr/token", (r) => r.fulfill({ json: { token: "t", expiresIn: 30 } }));
  await typeScript(page);
  await openReview(page);
  await page.getByTestId("mic-check").click();
  await expect(page.getByTestId("mic-check-status")).toHaveText("Listening…");
  await say(page, "First the browzer listens.");
  await page.getByRole("button", { name: "“browzer” means Browser" }).click();
  const saved = await page.evaluate(() => JSON.parse(sessionStorage.getItem("chalkify:setup")!).result.demo.pack.system.parts[0].aliases);
  expect(saved).toEqual(["browzer"]);
});

test("drawn live: what the board drew that the brief didn't have is logged during the talk, then offered back one by one", async ({ page }) => {
  await fakeDeepgram(page);
  await understood(page);
  await mockRoutes(page, [plan(0.95, draw({ kind: "diagram", title: "Storage", nodes: [{ id: "r", label: "Redis", icon: "database" }, { id: "q", label: "Queue" }], edges: [] }))]);
  await typeScript(page);
  await page.getByTestId("setup-open").click();
  await expect(page).toHaveURL(/\/board/, { timeout: 20_000 }); // the dev server may still be compiling /board
  await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
  await page.getByTestId("mic-toggle").click();
  await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "listening");
  await say(page, "We keep sessions in Redis behind a queue.");
  await expect.poll(() => aiShapes(page)).toHaveLength(1);
  await page.getByTestId("mic-toggle").click();
  await page.goto("/start/new");
  await expect(page.getByTestId("demo-live")).toContainText("Redis, from “We keep sessions in Redis behind a queue.”"); // the review opens itself
  await page.getByRole("button", { name: "Add to the brief" }).click();
  await expect(page.getByTestId("demo-live")).toContainText("Queue");
  await page.getByRole("button", { name: "Skip" }).click();
  await expect(page.getByTestId("demo-live")).toHaveCount(0);
  await expect(page.getByTestId("demo-pictures").getByRole("img", { name: "Redis" }).first()).toBeVisible();
});

test("phone width: the demo review never scrolls sideways; axe finds nothing", async ({ page }) => {
  await understood(page);
  await typeScript(page);
  await openReview(page);
  await expect(page.getByTestId("demo-brief")).toBeVisible();
  const { default: AxeBuilder } = await import("@axe-core/playwright");
  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  await page.setViewportSize({ width: 375, height: 800 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "test-results/setup-demo-phone.png", fullPage: true });
});
