// Code-run eval: a real Gemini model works out how small programs run (src/server/trace.ts), and each answer must
// pass cleanTrace and end with the data the program really ends with. Gemini lanes only (MODEL=<id> picks one).
// Run: pnpm eval:trace   (RUNS=2 to repeat, ONLY=<regex> for a subset; report in test-results/eval-trace.txt)
import { it } from "vitest";
import fs from "node:fs";
import { statesOf, type Trace, type ViewKind } from "@/board/trace";
import { lanesFromEnv, Pool } from "@/server/pool";
import { traceCode } from "@/server/trace";

interface Case { name: string; language: string; code: string; said: string; kind: ViewKind; want: string[] | Record<string, string> }

const CASES: Case[] = [
  {
    name: "python stack class", language: "Python", kind: "stack", want: ["3", "5"],
    said: "Let's run it: push 3, push 5, push 7 and then pop once.",
    code: `class Stack:
    def __init__(self):
        self.items = []

    def push(self, x):
        self.items.append(x)

    def pop(self):
        return self.items.pop()

s = Stack()
s.push(3)
s.push(5)
s.push(7)
s.pop()`,
  },
  {
    name: "java queue", language: "Java", kind: "queue", want: ["20", "30"],
    said: "Walk through this queue code line by line.",
    code: `Queue<Integer> q = new LinkedList<>();
q.add(10);
q.add(20);
q.add(30);
q.remove();`,
  },
  {
    name: "max of an array", language: "Python", kind: "vars", want: { best: "9" },
    said: "Show me how this finds the largest number in 4, 9, 2.",
    code: `nums = [4, 9, 2]
best = nums[0]
for n in nums:
    if n > best:
        best = n
print(best)`,
  },
  {
    name: "linked list insert at head", language: "C++", kind: "list", want: ["3", "2", "1"],
    said: "Dry run this: insert 1, then 2, then 3 at the head.",
    code: `Node* head = nullptr;
for (int v = 1; v <= 3; v++) {
    Node* n = new Node(v);
    n->next = head;
    head = n;
}`,
  },
  {
    name: "word count dict", language: "Python", kind: "map", want: { a: "2", b: "1" },
    said: "Trace how the counts dictionary fills up.",
    code: `words = ["a", "b", "a"]
counts = {}
for w in words:
    counts[w] = counts.get(w, 0) + 1`,
  },
  {
    name: "bst insert", language: "Python", kind: "tree", want: ["5", "3", "8"],
    said: "Let's see what happens to the tree when we insert 5, 3 and 8.",
    code: `def insert(root, v):
    if root is None:
        return Node(v)
    if v < root.val:
        root.left = insert(root.left, v)
    else:
        root.right = insert(root.right, v)
    return root

root = None
for v in [5, 3, 8]:
    root = insert(root, v)`,
  },
  {
    name: "js array reverse with two pointers", language: "JavaScript", kind: "array", want: ["4", "3", "2", "1"],
    said: "Run it with 1, 2, 3, 4 and show the pointers moving.",
    code: `function reverse(a) {
  let i = 0, j = a.length - 1;
  while (i < j) {
    [a[i], a[j]] = [a[j], a[i]];
    i++;
    j--;
  }
  return a;
}
reverse([1, 2, 3, 4]);`,
  },
];

/** The last value of the first view of `kind`; null when the trace has no such view. */
function finalOf(t: Trace, kind: ViewKind): string[] | Record<string, string> | null {
  const v = t.views.find((x) => x.kind === kind);
  if (!v) return null;
  const last = statesOf(t).at(-1)![v.id]!;
  // A string key or value shows as the program prints it ("a" or 'a'): the quotes are not part of it.
  const bare = (s: string) => s.replace(/^(["'])(.*)\1$/, "$2");
  return kind === "vars" || kind === "map" ? Object.fromEntries(last.pairs.map((p) => [bare(p.key), bare(p.value)])) : last.items.filter(Boolean).map(bare);
}

/** Wrong, or null when right: a list must match exactly; key/value pairs must hold every wanted key with its value. */
function check(t: Trace | null, c: Case): string | null {
  if (!t) return "no trace (failed checks or no answer)";
  const got = finalOf(t, c.kind);
  if (!got) return `no ${c.kind} view (views: ${t.views.map((v) => v.kind).join(", ")})`;
  if (Array.isArray(c.want)) return JSON.stringify(got) === JSON.stringify(c.want) ? null : `ends ${JSON.stringify(got)}, want ${JSON.stringify(c.want)}`;
  const bad = Object.entries(c.want).filter(([k, v]) => (got as Record<string, string>)[k] !== v);
  return bad.length ? `ends ${JSON.stringify(got)}, want ${JSON.stringify(c.want)}` : null;
}

it("traces small programs correctly", { timeout: 1_200_000 }, async () => {
  const env = Object.fromEntries(fs.readFileSync(".env.local", "utf8").split("\n").filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  // Gemini only: the board's default provider, and the one this feature was measured on.
  const gemini = lanesFromEnv({ GEMINI_API_KEYS: env.GEMINI_API_KEYS, GEMINI_API_KEY: env.GEMINI_API_KEY, GEMINI_MODEL: env.GEMINI_MODEL });
  const lanes = gemini.filter((l) => l.model === (process.env.MODEL ?? gemini[0]?.model));
  if (!lanes.length) throw new Error("no Gemini key in .env.local");
  const runs = Number(process.env.RUNS ?? 1), only = process.env.ONLY ? new RegExp(process.env.ONLY, "i") : null;
  const lines: string[] = [`model ${lanes[0]!.model}, ${lanes.length} key(s), ${new Date().toISOString()}`];
  let pass = 0, total = 0;
  const ms: number[] = [];
  for (const c of CASES.filter((x) => !only || only.test(x.name))) {
    for (let r = 0; r < runs; r++) {
      const pool = new Pool(lanes);
      const t0 = Date.now();
      const t = await traceCode({ language: c.language, lines: c.code.split("\n"), said: c.said }, { fetchFn: fetch, pool });
      const took = Date.now() - t0;
      ms.push(took);
      const bad = check(t, c);
      total++;
      if (!bad) pass++;
      lines.push(`${bad ? "FAIL" : "ok  "} ${c.name} (${took} ms, ${t?.steps.length ?? 0} steps)${bad ? `: ${bad}` : ""}`);
      if (t) lines.push(`     input: ${t.input} | result: ${t.result}`, ...t.steps.map((s, i) => `     ${i + 1}. L${s.line} ${s.say}`));
    }
  }
  ms.sort((a, b) => a - b);
  lines.push(`${pass}/${total} right; median ${ms[ms.length >> 1]} ms, slowest ${ms.at(-1)} ms`);
  fs.mkdirSync("test-results", { recursive: true });
  fs.writeFileSync("test-results/eval-trace.txt", lines.join("\n") + "\n");
  process.stdout.write(lines.join("\n") + "\n");
});
