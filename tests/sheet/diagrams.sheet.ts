// Writes contact sheets of picture diagrams and of every icon as PNGs, for eyeballing.
// Output: $DIAGRAM_SHEET_DIR, default test-results/diagrams.
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import { it } from "vitest";
import type { FreeformDiagram } from "@contracts/types";
import { BOIL } from "@/canvas/animation/motion";
import { ICONS, iconSvg } from "@/library/icons";
import { layoutFreeform, renderFreeformSvg } from "@/library/miss";
import { teamSvg } from "@/demo/team";

const OUT = resolve(process.env.DIAGRAM_SHEET_DIR ?? "test-results/diagrams");

/** The sample Demo Pack's system, as the live board draws it while the presenter names it. */
const room = "In the room", server = "Our server", cloud = "Cloud services";
const DEMO: Record<string, FreeformDiagram> = {
  "demo-2-parts": {
    nodes: [{ id: "browser", label: "Browser", icon: "browser", group: room }, { id: "deepgram", label: "Deepgram", icon: "mic", group: cloud }],
    edges: [{ from: "browser", to: "deepgram", label: "audio" }, { from: "deepgram", to: "browser", label: "text" }],
  },
  "demo-4-parts": {
    nodes: [
      { id: "browser", label: "Browser", icon: "browser", group: room }, { id: "deepgram", label: "Deepgram", icon: "mic", group: cloud },
      { id: "server", label: "App server", icon: "server", group: server }, { id: "gemini", label: "Gemini", icon: "chip", group: cloud },
    ],
    edges: [{ from: "browser", to: "deepgram", label: "audio" }, { from: "browser", to: "server", label: "words" }, { from: "server", to: "gemini", label: "asks" }],
  },
  "demo-full": {
    nodes: [
      { id: "presenter", label: "Presenter", icon: "person", group: room }, { id: "browser", label: "Browser", icon: "browser", group: room },
      { id: "deepgram", label: "Deepgram", icon: "mic", group: cloud }, { id: "server", label: "App server", icon: "server", group: server },
      { id: "gemini", label: "Gemini", icon: "chip", group: cloud },
    ],
    edges: [
      { from: "presenter", to: "browser", label: "speaks" }, { from: "browser", to: "deepgram", label: "audio" }, { from: "deepgram", to: "browser", label: "text" },
      { from: "browser", to: "server", label: "words" }, { from: "server", to: "gemini", label: "asks" }, { from: "gemini", to: "server", label: "tool calls" },
    ],
  },
  "lesson-chain": {
    nodes: [{ id: "a", label: "App", icon: "phone" }, { id: "b", label: "API", icon: "plug" }, { id: "q", label: "Queue", icon: "queue" }, { id: "db", label: "Database", icon: "database" }],
    edges: [{ from: "a", to: "b" }, { from: "b", to: "q", label: "jobs" }, { from: "q", to: "db" }],
  },
  "lesson-cycle": {
    nodes: [{ id: "s", label: "Sun", icon: "sun" }, { id: "c", label: "Clouds", icon: "cloud" }, { id: "r", label: "Rain", icon: "rain" }, { id: "w", label: "Sea", icon: "drop" }],
    edges: [{ from: "s", to: "c" }, { from: "c", to: "r" }, { from: "r", to: "w" }, { from: "w", to: "s" }],
  },
};

const HEAD = `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;padding:16px;background:#FCFBF7;color:#1C1D22;font:14px system-ui}
main{display:flex;flex-wrap:wrap;gap:16px;align-items:flex-start}figure{margin:0;border:1px solid #ddd;background:#FCFBF7}figcaption{padding:4px 8px;border-top:1px solid #eee}
[${BOIL.variant}]:not([${BOIL.variant}="0"]){display:none}</style></head><body><main>`;

it("writes the diagram and icon contact sheets", async () => {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const tab = await browser.newPage({ viewport: { width: 1640, height: 900 } });
  const shoot = async (body: string, name: string) => {
    const html = `${HEAD}${body}</main></body></html>`;
    writeFileSync(join(OUT, `${name}.html`), html);
    await tab.setContent(html);
    await tab.screenshot({ path: join(OUT, `${name}.png`), fullPage: true });
  };
  for (const [name, fd] of Object.entries(DEMO)) await shoot(`<figure>${renderFreeformSvg(layoutFreeform(fd))}<figcaption>${name}</figcaption></figure>`, name);
  const team = (n: number, photo?: string) => teamSvg({ product: "Chalkify", brand: "#3B3FD8", members: Array.from({ length: n }, (_, i) => ({ name: ["Shashank", "Asha Rao", "Ben Ito", "Chen Wei", "Dana Cruz", "Eli Park", "Fatima Noor"][i % 7]!, role: ["builder", "engineer", "design", "research", "growth", "infra", "sales"][i % 7]!, ...(photo && i === 1 ? { photo } : {}) })) }, `team${n}`).svg;
  await shoot(`<figure>${team(3)}<figcaption>team of 3</figcaption></figure>`, "team-3");
  await shoot(`<figure>${team(8)}<figcaption>team of 8</figcaption></figure><figure>${team(12)}<figcaption>team of 12 (the most a pack has)</figcaption></figure>`, "team-many");
  await shoot(ICONS.map((i) => `<figure><svg viewBox="0 0 100 100" width="130" height="130" style="color:#1C1D22">${iconSvg(i.id)}</svg><figcaption>${i.id}</figcaption></figure>`).join(""), "icons");
  await browser.close();
});
