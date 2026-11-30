// Each talk has its own board: a new talk opens clean, and an old talk opens with its own drawings, not the last one's.
import { expect, test, type Page } from "./fixtures";

const ready = (page: Page) => page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
type Ed = { createShape(s: unknown): void; getCurrentPageShapes(): { props: { w?: number } }[] };
const shapes = (page: Page) => page.evaluate(() => (window as unknown as { __chalkEditor: Ed }).__chalkEditor.getCurrentPageShapes().map((s) => s.props.w ?? 0));
const drawBox = (page: Page, w: number) => page.evaluate((w) => (window as unknown as { __chalkEditor: Ed }).__chalkEditor.createShape({ type: "geo", x: 100, y: 100, props: { w, h: 100 } }), w);

test("a new talk opens on a clean board, and each old talk opens with only its own drawings", async ({ page }) => {
  await page.goto("/board?s=talk-aaaaaaaaaaaa");
  await ready(page);
  await drawBox(page, 111);
  await expect.poll(() => shapes(page)).toEqual([111]);
  await page.waitForTimeout(1500); // tldraw writes to the browser's storage a moment after a change

  await page.goto("/board?s=talk-bbbbbbbbbbbb");
  await ready(page);
  await expect.poll(() => shapes(page)).toEqual([]);
  await drawBox(page, 222);
  await page.waitForTimeout(1500);

  await page.goto("/board?s=talk-aaaaaaaaaaaa");
  await ready(page);
  await expect.poll(() => shapes(page)).toEqual([111]);
  await page.goto("/board?s=talk-bbbbbbbbbbbb");
  await ready(page);
  await expect.poll(() => shapes(page)).toEqual([222]);
});
