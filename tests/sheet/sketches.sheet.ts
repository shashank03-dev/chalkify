// Contact sheet of AI sketches (draw_sketch) written the way the model writes them, next to a library doodle, to
// check they read as the same hand. Output: $SKETCH_SHEET_DIR, default test-results/sketches.
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import { it } from "vitest";
import { renderDoodle } from "@/library/doodles";
import { renderDoodleData } from "@/library/doodles/engine";
import { buildSketch, type SketchPartInput } from "@/library/sketch";

const OUT = resolve(process.env.SKETCH_SHEET_DIR ?? "test-results/sketches");

const SAMPLES: [string, SketchPartInput[]][] = [
  ["Early rocket", [
    { id: "body", label: "rocket", draw: "path M200 30 Q240 80 240 150 L240 300 L160 300 L160 150 Q160 80 200 30 Z bold" },
    { id: "tank", label: "fuel tank", draw: "rect 170 160 60 110", fill: "amber" },
    { id: "nozzle", label: "nozzle", draw: "path M170 300 L150 350 L250 350 L230 300 Z", fill: "red" },
  ]],
  ["Acoustic guitar", [
    { id: "body", label: "body", draw: "path M200 200 Q120 200 120 270 Q120 350 200 350 Q280 350 280 270 Q280 200 200 200 Z bold; circle 200 265 22", fill: "amber" },
    { id: "neck", label: "neck", draw: "rect 190 40 20 165" },
    { id: "strings", label: "strings", draw: "line 196 40 196 320 thin; line 204 40 204 320 thin" },
  ]],
  ["Smartphone app", [
    { id: "phone", label: "phone", draw: "rect 130 20 140 260 bold; circle 200 262 8" },
    { id: "screen", label: "login screen", draw: "rect 142 44 116 200", fill: "blue" },
    { id: "button", label: "sign in", draw: "rect 160 190 80 26", fill: "green" },
  ]],
];

it("writes the sketch contact sheet", async () => {
  mkdirSync(OUT, { recursive: true });
  const cards = SAMPLES.map(([title, parts]) => {
    const r = renderDoodleData(buildSketch(title, parts)!, { seed: title, labels: true });
    return `<figure><svg viewBox="0 0 ${r.w} ${r.h}" width="420" height="420">${r.svg}</svg><figcaption>sketch · ${title}</figcaption></figure>`;
  });
  const ref = renderDoodle("house", { seed: "house", labels: true })!;
  cards.push(`<figure><svg viewBox="0 0 ${ref.w} ${ref.h}" width="420" height="420">${ref.svg}</svg><figcaption>library doodle · house</figcaption></figure>`);
  const html = `<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;padding:16px;background:#FCFBF7;color:#1C1D22;font:14px system-ui"><main style="display:grid;grid-template-columns:repeat(2,420px);gap:12px">${cards.map((c) => c.replace("<figure>", '<figure style="margin:0;border:1px solid #ddd">')).join("")}</main></body></html>`;
  writeFileSync(join(OUT, "sketches.html"), html);
  const browser = await chromium.launch();
  const tab = await browser.newPage({ viewport: { width: 900, height: 900 } });
  await tab.setContent(html);
  await tab.screenshot({ path: join(OUT, "sketches.png"), fullPage: true });
  await browser.close();
});
