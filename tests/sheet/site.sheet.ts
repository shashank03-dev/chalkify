// Contact sheet of the site's art files (src/site/art.ts, served from /art), for eyeballing: `pnpm sheet:site`.
// Each character is shown as the page stacks it: body, moving part, act marks and eyes. Output: test-results/site.
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import { it } from "vitest";
import { artFile, artNames } from "@/site/art";
import { CAST, CHARACTER_IDS } from "@/site/cast";

const OUT = resolve(process.env.SITE_SHEET_DIR ?? "test-results/site");
const img = (name: string, style = "") => {
  const svg = artFile(`${name}.svg`);
  return svg ? `<img style="position:absolute;inset:0;width:100%;height:100%;${style}" src="data:image/svg+xml;utf8,${encodeURIComponent(svg)}">` : "";
};
const HEAD = `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;padding:24px;background:#fafaf9;color:#1c1d22;font:13px -apple-system,system-ui}
main{display:flex;flex-wrap:wrap;gap:24px;align-items:flex-end}figure{margin:0;text-align:center}.c{position:relative;width:200px;height:220px}</style></head><body><main>`;

it("writes the site contact sheet", async () => {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const tab = await browser.newPage({ viewport: { width: 1400, height: 700 }, deviceScaleFactor: 2 });
  const shoot = async (body: string, name: string) => {
    const html = `${HEAD}${body}</main></body></html>`;
    writeFileSync(join(OUT, `${name}.html`), html);
    await tab.setContent(html);
    await tab.waitForTimeout(300);
    await tab.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });
  };
  const chars = CHARACTER_IDS.map((id) => {
    const c = CAST[id];
    const pupils = c.eyes.map((e) => `<circle cx="${e.cx + 2}" cy="${e.cy + 1}" r="${e.r * 0.46}" fill="#1c1d22"/>`).join("");
    const limb = c.limb ? img(`char-${id}-limb-still`, `transform-origin:${c.limb.pivot[0] / 2}% ${c.limb.pivot[1] / 2.2}%;transform:rotate(-14deg)`) : "";
    return `<figure><div class="c">${img(`char-${id}-still`)}${limb}${c.act ? img(`char-${id}-act-still`) : ""}${img(`char-${id}-eyes`)}<svg viewBox="0 0 200 220" style="position:absolute;inset:0">${pupils}</svg></div><figcaption>${id}</figcaption></figure>`;
  }).join("");
  await shoot(chars, "characters");
  const draws = artNames().filter((n) => n.startsWith("draw-")).map((n) => `<figure>${img(n.slice(0, -4), "position:static;width:auto;height:auto;max-width:640px")}<figcaption>${n}</figcaption></figure>`).join("");
  await shoot(draws, "drawings");
  await browser.close();
});
