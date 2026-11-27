// Asks a real model (the first lane in .env.local; PROVIDER / MODEL narrow it, as in the agent eval) to sketch
// things no doodle, library drawing or icon shows, and renders what comes back. Spends real model calls.
// Run: pnpm vitest run -c vitest.sheet.config.ts tests/sheet/live-sketches.sheet.ts -> test-results/sketches/live.png
import fs from "node:fs";
import { chromium } from "@playwright/test";
import { it } from "vitest";
import { askAgent } from "@/server/agent";
import { toPlan } from "@/server/gemini";
import { lanesFromEnv } from "@/server/pool";
import { renderDoodleData } from "@/library/doodles/engine";

const SAYS = [
  "A windmill has four big sails on top of a tall tower, and the wind turns the sails.",
  "A lighthouse is a tall tower with a lamp room at the top that warns ships at night.",
  "The sewing machine has a needle, a spool of thread on top and a foot pedal.",
];

it("renders live sketches", async () => {
  const env = Object.fromEntries(fs.readFileSync(".env.local", "utf8").split("\n").filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  const lanes = lanesFromEnv(env).filter((l) => (!process.env.PROVIDER || l.id.startsWith(process.env.PROVIDER)) && (!process.env.MODEL || l.model === process.env.MODEL));
  if (!lanes.length) throw new Error("no lane: set a provider key in .env.local");
  fs.mkdirSync("test-results/sketches", { recursive: true });
  const cards: string[] = [];
  for (const [i, say] of SAYS.entries()) {
    const ctx = { recent: say, fresh: say, board: [] };
    const a = await askAgent(ctx, lanes[i % lanes.length]!, fetch, AbortSignal.timeout(20000));
    fs.writeFileSync(`test-results/sketches/live-${i + 1}.json`, JSON.stringify(a, null, 1));
    const st = a.ok ? toPlan(a.calls, ctx).steps.find((s) => s.do === "draw" && s.item.kind === "sketch") : undefined;
    if (st?.do === "draw" && st.item.kind === "sketch") {
      const r = renderDoodleData(st.item.sketch, { seed: say, labels: true });
      cards.push(`<figure style="margin:0;border:1px solid #ddd"><svg viewBox="0 0 ${r.w} ${r.h}" width="420" height="420">${r.svg}</svg><figcaption>${st.item.title}</figcaption></figure>`);
    } else cards.push(`<figure style="margin:0;border:1px solid #ddd"><pre>no sketch: ${a.ok ? a.calls.map((c) => c.name).join(", ") : a.kind}</pre></figure>`);
  }
  const b = await chromium.launch();
  const t = await b.newPage({ viewport: { width: 1340, height: 500 } });
  await t.setContent(`<body style="background:#FCFBF7;color:#1C1D22;font:14px system-ui"><main style="display:grid;grid-template-columns:repeat(3,420px);gap:12px">${cards.join("")}</main></body>`);
  await t.screenshot({ path: "test-results/sketches/live.png", fullPage: true });
  await b.close();
}, 120_000);
