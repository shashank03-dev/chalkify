// Decision quality eval: real Gemini, labelled sentences (teaching, doodles and orders), paced for the free tier (15 requests/min).
// Run: pnpm eval:decide   (needs GEMINI_API_KEY in .env.local; ~2 min; report in test-results/eval-decide.txt)
import { it } from "vitest";
import fs from "node:fs";
import { systemPrompt, userPrompt } from "@/board/prompt";
import { parseDecision } from "@/board/decision";
import type { BoardItem, Op } from "@/board/types";

type Row = [string, string] | [string, string, [string, string][]];
const TREE: Row = ["diagram", "Binary tree", [["root", "Root"], ["left", "Left child"], ["right", "Right child"]]];
const FMA: Row = ["formula", "F = ma", [["v1", "F: net force"], ["v2", "m: mass"]]];
const LESSON: Row[] = [["note", "Forces"], TREE, FMA];

const CASES: [string, Row[], string][] = [
  ["Good morning everyone, please settle down.", [], "none"],
  ["Today we will learn Newton's second law.", [], "note"],
  ["The net force on an object equals its mass times its acceleration, F equals m a.", [["note", "Newton's Second Law"]], "formula"],
  ["Now picture a block resting on an inclined plane at thirty degrees, with gravity pulling it down.", [["note", "Newton's Second Law"]], "component"],
  ["Okay, does anyone have a question?", [["note", "Newton's Second Law"]], "none"],
  ["Speed is distance divided by time.", [["note", "Speed"]], "formula"],
  ["Speed is distance divided by time.", [], "formula"],
  ["A binary tree has a root, and every node has at most two children.", [], "component"],
  ["Photosynthesis takes in carbon dioxide and water, uses sunlight, and gives out glucose and oxygen.", [], "diagram|formula|component"],
  ["The mitochondria is the powerhouse of the cell, it makes energy.", [], "note|component|doodle"],
  ["A plant cell has a cell wall, a membrane, a nucleus and chloroplasts.", [], "doodle"],
  ["The heart has four chambers: two atria and two ventricles.", [], "doodle"],
  ["A volcano erupts when magma rises from the magma chamber through the vent.", [], "doodle|diagram"],
  ["Alright, open your notebooks to page forty.", [], "none"],
  ["So, um, yeah, okay.", [], "none"],
  ["Scratch that, remove the last drawing.", [["formula", "Speed"]], "undo"],
  ["Ohm's law: voltage equals current times resistance.", [], "formula"],
  // Orders (the browser grammar catches the short ones first; these reach the model).
  ["Okay class, let me clean the whole board off before we move on to waves.", LESSON, "command:clear"],
  ["Can you point out the root node in the tree diagram?", LESSON, "command:highlight:s2.root"],
  ["Zoom in on the formula please.", LESSON, "command:zoom_to:s3(\\.v\\d)?"],
  ["Remove the tree diagram from the board.", LESSON, "command:remove:s2"],
  ["Make the tree a bit bigger so the back row can see it.", LESSON, "command:enlarge:s2"],
  ["Write the definition of inertia on the board.", LESSON, "note"],
  ["Show that formula as a diagram instead.", LESSON, "replace:s3:diagram"],
  ["Point out the aorta on the heart.", [["doodle", "Heart", [["aorta", "aorta"], ["septum", "septum"]]]], "command:highlight:s1.aorta"],
  ["Now we erase the error term from both sides of the equation.", LESSON, "none|note|formula"],
  ["If you zoom in on a leaf you would see tiny cells called stomata.", LESSON, "none|note|diagram|component"],
];

/** Same short refs the prompt shows (s1, s2.root) so expectations read like the prompt. */
function describe(ops: Op[], board: BoardItem[]): string {
  return ops.map((o) => ("target" in o ? `${o.op}:s${board.findIndex((b) => b.id === o.target.id) + 1}${o.target.part ? "." + o.target.part : ""}` : o.op)).join("+");
}

it("decision quality", async () => {
  const env = Object.fromEntries(fs.readFileSync(".env.local", "utf8").split("\n").filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  const variant = process.env.VARIANT ?? "current prompt";
  const thinking = process.env.THINKING ?? "minimal";
  const model = process.env.MODEL ?? "gemini-3.5-flash-lite";
  const sys = systemPrompt();
  const out: string[] = [];
  let pass = 0, ms = 0, n = 0;
  for (const [fresh, board, want] of CASES) {
    const items: BoardItem[] = board.map(([kind, title, parts], i) => ({ id: `shape:${i}`, kind: kind as never, title, ...(kind === "note" ? { heading: true } : {}), ...(parts ? { parts: parts.map(([id, label]) => ({ id, label })) } : {}) }));
    const t = Date.now();
    let text = "";
    for (let attempt = 0; attempt < 3 && !text; attempt++) {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${env.GEMINI_API_KEY}`, { method: "POST", signal: AbortSignal.timeout(20000), headers: { "content-type": "application/json" }, body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents: [{ role: "user", parts: [{ text: userPrompt({ recent: fresh, fresh, board: items }) }] }], generationConfig: { responseMimeType: "application/json", temperature: 0, maxOutputTokens: 800, thinkingConfig: { thinkingLevel: thinking } } }) }).catch(() => null);
      if (r?.ok) { const j = await r.json(); text = j.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").filter(Boolean).join("") ?? ""; }
      else await new Promise((res) => setTimeout(res, 5000));
    }
    const took = Date.now() - t; ms += took; n++;
    const d = parseDecision(text, items);
    const kinds = d.items.map((i) => i.kind).join("+");
    const got = d.action === "command" ? `command:${describe(d.ops ?? [], items)}`
      : d.action === "replace_last" && d.replaces ? `replace:${describe([{ op: "remove", target: d.replaces }], items).slice(7)}:${kinds}`
      : d.action === "draw" || d.action === "replace_last" ? kinds : d.action;
    const first = got.split("+")[0]!;
    const ok = new RegExp(`^(${want})$`).test(first) && (d.action === "none" || d.confidence >= 0.8);
    if (ok) pass++;
    out.push(`${ok ? "PASS" : "FAIL"} ${String(took).padStart(5)}ms want=${want.padEnd(10)} got=${got.padEnd(14)} conf=${d.confidence} raw=${text.replace(/\s+/g, " ").slice(0, 90)}`);
    await new Promise((res) => setTimeout(res, 4500)); // free tier: 15 requests / min
  }
  out.push(`${variant} thinking=${thinking} ${model}: ${pass}/${CASES.length}, avg ${Math.round(ms / n)} ms`);
  fs.mkdirSync("test-results", { recursive: true });
  fs.writeFileSync(process.env.OUT ?? "test-results/eval-decide.txt", out.join("\n") + "\n");
  process.stdout.write(`${out.at(-1)}\n`);
}, 600000);
