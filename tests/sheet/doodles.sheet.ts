// Writes contact sheets of every doodle (labelled) as PNGs: one full sheet plus pages of 6 big enough to judge.
// Output: $DOODLE_SHEET_DIR, default test-results/doodles.
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import { it } from "vitest";
import { DOODLES, renderDoodle } from "@/library/doodles";

const OUT = resolve(process.env.DOODLE_SHEET_DIR ?? "test-results/doodles");

function card(id: string, title: string, cell: number) {
  const r = renderDoodle(id, { seed: id, labels: true })!;
  return `<figure><svg viewBox="0 0 ${r.w} ${r.h}" width="${cell}" height="${cell}">${r.svg}</svg><figcaption>${title} · ${id}</figcaption></figure>`;
}

function page(ids: typeof DOODLES, cell: number, cols: number) {
  return `<!doctype html><html><head><meta charset="utf-8"><link href="https://fonts.googleapis.com/css2?family=Kalam:wght@400;700&display=block" rel="stylesheet">
<style>:root{--font-hand:Kalam}body{margin:0;padding:16px;background:#FCFBF7;color:#1C1D22;font:14px system-ui}main{display:grid;grid-template-columns:repeat(${cols},${cell}px);gap:12px}
figure{margin:0;border:1px solid #ddd;background:#FCFBF7}figcaption{padding:4px 8px;border-top:1px solid #eee}</style></head>
<body><main>${ids.map((d) => card(d.id, d.title, cell)).join("")}</main></body></html>`;
}

it("writes the doodle contact sheets", async () => {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const tab = await browser.newPage({ viewport: { width: 1640, height: 900 } });
  const shoot = async (html: string, name: string) => {
    writeFileSync(join(OUT, `${name}.html`), html);
    await tab.setContent(html, { waitUntil: "networkidle" }).catch(() => tab.setContent(html));
    await tab.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });
  };
  await shoot(page(DOODLES, 300, 5), "all");
  for (let i = 0; i < DOODLES.length; i += 6) await shoot(page(DOODLES.slice(i, i + 6), 520, 3), `page-${i / 6 + 1}`);
  await browser.close();
});
