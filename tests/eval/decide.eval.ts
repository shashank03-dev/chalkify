// Decision quality eval: real Gemini, labelled sentences (teaching, doodles and orders), paced for the free tier (15 requests/min).
// Run: pnpm eval:decide   (needs GEMINI_API_KEY in .env.local; ~2 min; report in test-results/eval-decide.txt)
import { it } from "vitest";
import fs from "node:fs";
import { systemPrompt, userPrompt } from "@/board/prompt";
import { parseDecision } from "@/board/decision";
import { normText, type BoardItem, type Item, type Op } from "@/board/types";
import { itemTitle } from "@/board/types";
import { GENERATION } from "@/server/gemini";

type Row = [string, string] | [string, string, [string, string][]];
const TREE: Row = ["diagram", "Binary tree", [["root", "Root"], ["left", "Left child"], ["right", "Right child"]]];
const FMA: Row = ["formula", "F = ma", [["v1", "F: net force"], ["v2", "m: mass"]]];
const LESSON: Row[] = [["note", "Forces"], TREE, FMA];
const PLASSEY: Row[] = [["note", "Battle of Plassey"], ["diagram", "Battle of Plassey", [["clive", "Robert Clive"], ["siraj", "Siraj-ud-Daulah"], ["bengal", "British rule Bengal"]]]];

const CASES: [string, Row[], string][] = [
  ["Good morning everyone, please settle down.", [], "none"],
  ["Today we will learn Newton's second law.", [], "note"],
  ["The net force on an object equals its mass times its acceleration, F equals m a.", [["note", "Newton's Second Law"]], "formula"],
  ["Now picture a block resting on an inclined plane at thirty degrees, with gravity pulling it down.", [["note", "Newton's Second Law"]], "component"],
  ["Okay, does anyone have a question?", [["note", "Newton's Second Law"]], "none"],
  ["Speed is distance divided by time.", [["note", "Speed"]], "formula"],
  ["Speed is distance divided by time.", [], "formula"],
  ["A binary tree has a root, and every node has at most two children.", [], "component"],
  ["Photosynthesis takes in carbon dioxide and water, uses sunlight, and gives out glucose and oxygen.", [], "picture|formula|component|doodle"],
  ["The mitochondria is the powerhouse of the cell, it makes energy.", [], "note|component|doodle|picture|diagram"],
  ["A plant cell has a cell wall, a membrane, a nucleus and chloroplasts.", [], "doodle|component"],
  ["The heart has four chambers: two atria and two ventricles.", [], "doodle"],
  ["A volcano erupts when magma rises from the magma chamber through the vent.", [], "doodle|picture"],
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
  ["Show that formula as a diagram instead.", LESSON, "replace:s3:(diagram|picture)"],
  ["Point out the aorta on the heart.", [["doodle", "Heart", [["aorta", "aorta"], ["septum", "septum"]]]], "command:highlight:s1.aorta"],
  ["Now we erase the error term from both sides of the equation.", LESSON, "none|note|formula"],
  ["If you zoom in on a leaf you would see tiny cells called stomata.", LESSON, "none|note|diagram|picture|component|doodle"],
  // Drawing skill: guess the topic picture, pictures over words, nothing off the lesson, no repeats.
  ["Today we will talk about the Battle of Plassey.", [], "note\\+picture"],
  ["Today's lesson is about the Industrial Revolution.", [], "note\\+picture"],
  ["Let's learn about the water cycle today.", [], "note\\+(doodle|picture|component)"],
  ["The sun heats the sea, the water rises and forms clouds, and then it falls back down as rain.", [], "doodle|picture|component"],
  ["Plants need sunlight, water and carbon dioxide to make their own food.", [], "picture|doodle|component|formula"],
  ["By the way, did any of you watch the cricket match last night?", LESSON, "none"],
  ["So in this battle Robert Clive defeated Siraj-ud-Daulah.", PLASSEY, "none"],
  ["Mir Jafar, the Nawab's own army chief, betrayed him and joined the British.", PLASSEY, "picture"],
  // Plain shapes and named things asked for by name (reproduced as "none" / a wrong zoom on 2026-11-25).
  ["Draw a circle.", [], "shape"],
  ["Draw a square.", LESSON, "shape"],
  ["Can you draw a triangle with the word roof written under it?", [], "shape"],
  ["Draw a book.", [], "doodle|picture"],
  ["Focus on the tree diagram.", LESSON, "command:zoom_to:s2(\\.\\w+)?"],
];

/** "picture" is a diagram where at least half the nodes have an icon. */
const kindOf = (i: Item) => (i.kind === "diagram" && i.nodes.filter((nd) => nd.icon).length * 2 >= i.nodes.length ? "picture" : i.kind);

/** Same short refs the prompt shows (s1, s2.root) so expectations read like the prompt. */
function describe(ops: Op[], board: BoardItem[]): string {
  return ops.map((o) => ("target" in o ? `${o.op}:s${board.findIndex((b) => b.id === o.target.id) + 1}${o.target.part ? "." + o.target.part : ""}` : o.op)).join("+");
}

it("decision quality", async () => {
  const env = Object.fromEntries(fs.readFileSync(".env.local", "utf8").split("\n").filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  const variant = process.env.VARIANT ?? "current prompt";
  const thinking = process.env.THINKING ?? "minimal";
  const model = process.env.MODEL ?? "gemini-3.5-flash-lite";
  const key = env.GEMINI_API_KEY || (env.GEMINI_API_KEYS ?? "").split(",")[0]!.trim();
  const only = process.env.ONLY ? new RegExp(process.env.ONLY, "i") : null;
  const sys = systemPrompt();
  const out: string[] = [];
  let pass = 0, ms = 0, n = 0, drawn = 0, pictures = 0;
  for (const [fresh, board, want] of CASES.filter(([f]) => !only || only.test(f))) {
    const items: BoardItem[] = board.map(([kind, title, parts], i) => ({ id: `shape:${i}`, kind: kind as never, title, ...(kind === "note" ? { heading: true } : {}), ...(parts ? { parts: parts.map(([id, label]) => ({ id, label })) } : {}) }));
    const t = Date.now();
    let text = "";
    let tokens = 0;
    for (let attempt = 0; attempt < 3 && !text; attempt++) {
      // Production settings (same token cap and thinking level), so a cut-off answer fails here too.
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: "POST", signal: AbortSignal.timeout(20000), headers: { "content-type": "application/json", "x-goog-api-key": key }, body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents: [{ role: "user", parts: [{ text: userPrompt({ recent: fresh, fresh, board: items }) }] }], generationConfig: { ...GENERATION, thinkingConfig: { thinkingLevel: thinking } } }) }).catch(() => null);
      if (r?.ok) {
        const j = await r.json();
        text = j.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").filter(Boolean).join("") ?? "";
        tokens = j.usageMetadata?.candidatesTokenCount ?? 0;
        try { JSON.parse(text); } catch { text = ""; } // cut off: production drops it too
      } else await new Promise((res) => setTimeout(res, 5000));
    }
    const took = Date.now() - t; ms += took; n++;
    const d = parseDecision(text, items);
    // Same kind and title as a drawing on the board: the session drops it as a repeat (session.apply), so it never shows.
    const kinds = d.items.map((i) => kindOf(i) + (items.some((b) => b.kind === i.kind && normText(b.title) === normText(itemTitle(i))) ? "(dropped)" : "")).join("+");
    for (const i of d.action === "draw" || d.action === "replace_last" ? d.items : []) { drawn++; if (kindOf(i) !== "note" && kindOf(i) !== "diagram" && kindOf(i) !== "formula") pictures++; }
    const got = d.action === "command" ? `command:${describe(d.ops ?? [], items)}`
      : d.action === "replace_last" && d.replaces ? `replace:${describe([{ op: "remove", target: d.replaces }], items).slice(7)}:${kinds}`
      : d.action === "draw" || d.action === "replace_last" ? kinds : d.action;
    // A "+" in the expectation checks every item in order; otherwise the first item only. No answer always fails.
    const ok = !!text && new RegExp(`^(${want})$`).test(want.includes("+") ? got : got.split("+")[0]!) && (d.action === "none" || d.confidence >= 0.8);
    if (ok) pass++;
    out.push(`${ok ? "PASS" : "FAIL"} ${String(took).padStart(5)}ms ${String(tokens).padStart(3)}tok want=${want.padEnd(10)} got=${got.padEnd(14)} conf=${d.confidence} raw=${text ? text.replace(/\s+/g, " ").slice(0, 600) : "(no answer)"}`);
    await new Promise((res) => setTimeout(res, 4500)); // free tier: 15 requests / min
  }
  out.push(`${variant} thinking=${thinking} ${model}: ${pass}/${n}, avg ${Math.round(ms / n)} ms, pictures ${pictures}/${drawn} drawn items (doodle, component, icon diagram)`);
  fs.mkdirSync("test-results", { recursive: true });
  fs.writeFileSync(process.env.OUT ?? "test-results/eval-decide.txt", out.join("\n") + "\n");
  process.stdout.write(`${out.at(-1)}\n`);
}, 600000);
