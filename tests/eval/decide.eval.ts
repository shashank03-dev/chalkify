// Decision quality eval: real Gemini, 14 labelled sentences, paced for the free tier (15 requests/min).
// Run: pnpm eval:decide   (needs GEMINI_API_KEY in .env.local; ~2 min; report in test-results/eval-decide.txt)
import { it } from "vitest";
import fs from "node:fs";
import { systemPrompt, userPrompt } from "@/board/prompt";
import { parseDecision } from "@/board/decision";

const CASES: [string, [string, string][], string][] = [
  ["Good morning everyone, please settle down.", [], "none"],
  ["Today we will learn Newton's second law.", [], "note"],
  ["The net force on an object equals its mass times its acceleration, F equals m a.", [["note", "Newton's Second Law"]], "formula"],
  ["Now picture a block resting on an inclined plane at thirty degrees, with gravity pulling it down.", [["note", "Newton's Second Law"]], "component"],
  ["Okay, does anyone have a question?", [["note", "Newton's Second Law"]], "none"],
  ["Speed is distance divided by time.", [["note", "Speed"]], "formula"],
  ["Speed is distance divided by time.", [], "formula"],
  ["A binary tree has a root, and every node has at most two children.", [], "component"],
  ["Photosynthesis takes in carbon dioxide and water, uses sunlight, and gives out glucose and oxygen.", [], "diagram|formula|component"],
  ["The mitochondria is the powerhouse of the cell, it makes energy.", [], "note|component"],
  ["Alright, open your notebooks to page forty.", [], "none"],
  ["So, um, yeah, okay.", [], "none"],
  ["Scratch that, remove the last drawing.", [["formula", "Speed"]], "undo"],
  ["Ohm's law: voltage equals current times resistance.", [], "formula"],
];

it("decision quality", async () => {
  const env = Object.fromEntries(fs.readFileSync(".env.local", "utf8").split("\n").filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  const variant = process.env.VARIANT ?? "current prompt";
  const thinking = process.env.THINKING ?? "minimal";
  const model = process.env.MODEL ?? "gemini-3.5-flash-lite";
  const sys = systemPrompt();
  const out: string[] = [];
  let pass = 0, ms = 0, n = 0;
  for (const [fresh, board, want] of CASES) {
    const t = Date.now();
    let text = "";
    for (let attempt = 0; attempt < 3 && !text; attempt++) {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${env.GEMINI_API_KEY}`, { method: "POST", signal: AbortSignal.timeout(20000), headers: { "content-type": "application/json" }, body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents: [{ role: "user", parts: [{ text: userPrompt({ recent: fresh, fresh, board: board.map(([kind, title], i) => ({ id: String(i), kind: kind as never, title, heading: kind === "note" })) }) }] }], generationConfig: { responseMimeType: "application/json", temperature: 0, maxOutputTokens: 800, thinkingConfig: { thinkingLevel: thinking } } }) }).catch(() => null);
      if (r?.ok) { const j = await r.json(); text = j.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? "").filter(Boolean).join("") ?? ""; }
      else await new Promise((res) => setTimeout(res, 5000));
    }
    const took = Date.now() - t; ms += took; n++;
    const d = parseDecision(text);
    const got = d.action === "draw" || d.action === "replace_last" ? d.items.map((i) => i.kind).join("+") : d.action;
    const ok = new RegExp(`^(${want})$`).test(got.split("+")[0]!) && (d.action === "none" || d.confidence >= 0.8);
    if (ok) pass++;
    out.push(`${ok ? "PASS" : "FAIL"} ${String(took).padStart(5)}ms want=${want.padEnd(10)} got=${got.padEnd(14)} conf=${d.confidence} raw=${text.replace(/\s+/g, " ").slice(0, 90)}`);
    await new Promise((res) => setTimeout(res, 4500)); // free tier: 15 requests / min
  }
  out.push(`${variant} thinking=${thinking} ${model}: ${pass}/${CASES.length}, avg ${Math.round(ms / n)} ms`);
  fs.mkdirSync("test-results", { recursive: true });
  fs.writeFileSync(process.env.OUT ?? "test-results/eval-decide.txt", out.join("\n") + "\n");
  process.stdout.write(`${out.at(-1)}\n`);
}, 600000);
