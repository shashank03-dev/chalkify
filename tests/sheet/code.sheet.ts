// Contact sheet of code drawings (src/library/code.ts): a plain card with notes, and frames of runs over every kind
// of data view, to check they read from the back of a room. Output: test-results/code/*.png. Run: pnpm sheet:code
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { chromium } from "@playwright/test";
import { it } from "vitest";
import { codeSvg, type CodeFrame } from "@/library/code";
import { cleanTrace, type CodeData } from "@/board/trace";

const OUT = resolve("test-results/code");

const STACK = `class Stack:
    def __init__(self):
        self.items = []

    def push(self, x):
        self.items.append(x)

    def pop(self):
        return self.items.pop()

s = Stack()
s.push(3)
s.push(5)
s.pop()`.split("\n");

const stackTrace = cleanTrace({
  input: "push 3, push 5, pop", result: "The stack holds 3; pop gave back 5.",
  views: [{ id: "items", kind: "stack", label: "s.items" }],
  steps: [
    { line: 11, say: "s = Stack(): a new, empty stack.", set: [{ view: "items", items: [] }] },
    { line: 12, say: "push(3): 3 goes on top of the stack.", set: [{ view: "items", items: ["3"] }] },
    { line: 13, say: "push(5): 5 goes on top, above 3.", set: [{ view: "items", items: ["3", "5"] }] },
    { line: 14, say: "pop(): the top item, 5, comes off and is returned.", set: [{ view: "items", items: ["3"] }] },
  ],
}, STACK)!;

const REV = `function reverse(a) {
  let i = 0, j = a.length - 1;
  while (i < j) {
    [a[i], a[j]] = [a[j], a[i]];
    i++;
    j--;
  }
  return a;
}`.split("\n");
const revTrace = cleanTrace({
  input: "a = [1, 2, 3, 4]", result: "Returns [4, 3, 2, 1].",
  views: [{ id: "a", kind: "array", label: "a" }, { id: "out", kind: "output", label: "output" }],
  steps: [
    { line: 2, say: "i starts at 0 and j at 3, the two ends.", set: [{ view: "a", items: ["1", "2", "3", "4"], marks: [{ name: "i", at: 0 }, { name: "j", at: 3 }] }] },
    { line: 4, say: "Swap a[0] and a[3]: 4 and 1 change places.", set: [{ view: "a", items: ["4", "2", "3", "1"], marks: [{ name: "i", at: 0 }, { name: "j", at: 3 }] }] },
    { line: 5, say: "i moves right to 1.", set: [{ view: "a", items: ["4", "2", "3", "1"], marks: [{ name: "i", at: 1 }, { name: "j", at: 3 }] }] },
  ],
}, REV)!;

const BST = ["root = None", "for v in [5, 3, 8, 4]:", "    root = insert(root, v)", "print(inorder(root))"];
const bstTrace = cleanTrace({
  input: "insert 5, 3, 8, 4", result: "In order: 3 4 5 8",
  views: [{ id: "t", kind: "tree", label: "root" }, { id: "v", kind: "vars", label: "variables" }, { id: "o", kind: "output", label: "output" }],
  steps: [
    { line: 3, say: "5 becomes the root.", set: [{ view: "t", items: ["5"] }, { view: "v", pairs: [{ key: "v", value: "5" }] }] },
    { line: 3, say: "3 < 5, so 3 goes left.", set: [{ view: "t", items: ["5", "3"] }, { view: "v", pairs: [{ key: "v", value: "3" }] }] },
    { line: 3, say: "8 > 5, so 8 goes right.", set: [{ view: "t", items: ["5", "3", "8"] }, { view: "v", pairs: [{ key: "v", value: "8" }] }] },
    { line: 3, say: "4 < 5 goes left, 4 > 3 goes right of 3.", set: [{ view: "t", items: ["5", "3", "8", "null", "4"], marks: [{ name: "new", at: 4 }] }, { view: "v", pairs: [{ key: "v", value: "4" }] }] },
    { line: 4, say: "Print the tree in order.", set: [{ view: "o", items: ["[3, 4, 5, 8]"] }] },
  ],
}, BST)!;

const BFS = ["from collections import deque", "q = deque([\"A\"])", "seen = {\"A\"}", "while q:", "    node = q.popleft()", "    for n in graph[node]:", "        if n not in seen:", "            seen.add(n)", "            q.append(n)"];
const bfsTrace = cleanTrace({
  input: "graph A-B, A-C, B-D, C-D from A", result: "Visited A, B, C, D.",
  views: [{ id: "g", kind: "graph", label: "graph" }, { id: "q", kind: "queue", label: "q" }, { id: "m", kind: "map", label: "seen" }],
  steps: [
    { line: 2, say: "The queue starts with A.", set: [{ view: "g", items: ["A", "B", "C", "D"], edges: [{ from: "A", to: "B" }, { from: "A", to: "C" }, { from: "B", to: "D" }, { from: "C", to: "D" }] }, { view: "q", items: ["A"] }] },
    { line: 5, say: "Take A from the front.", set: [{ view: "q", items: [] }, { view: "g", items: ["A", "B", "C", "D"], edges: [{ from: "A", to: "B" }, { from: "A", to: "C" }, { from: "B", to: "D" }, { from: "C", to: "D" }], marks: [{ name: "node", at: 0 }] }] },
    { line: 9, say: "B and C are new: they join the back of the queue.", set: [{ view: "q", items: ["B", "C"] }, { view: "m", pairs: [{ key: "A", value: "seen" }, { key: "B", value: "seen" }, { key: "C", value: "seen" }] }] },
  ],
}, BFS)!;

const LIST = ["head = None", "for v in [1, 2, 3]:", "    head = Node(v, head)"];
const listTrace = cleanTrace({
  input: "insert 1, 2, 3 at the head", result: "The list is 3 -> 2 -> 1.",
  views: [{ id: "l", kind: "list", label: "head" }],
  steps: [
    { line: 3, say: "Node 1 becomes the head.", set: [{ view: "l", items: ["1"] }] },
    { line: 3, say: "Node 2 goes in front and points to 1.", set: [{ view: "l", items: ["2", "1"] }] },
    { line: 3, say: "Node 3 goes in front and points to 2.", set: [{ view: "l", items: ["3", "2", "1"], marks: [{ name: "head", at: 0 }] }] },
  ],
}, LIST)!;

const card: CodeData = { title: "A stack with push and pop", language: "Python", lines: STACK, notes: [{ line: 6, text: "adds x on top" }, { line: 9, text: "removes and returns the top" }] };
const SHEETS: [string, CodeData, CodeFrame][] = [
  ["card", card, null],
  ["stack-ready", { ...card, trace: stackTrace }, null],
  ["stack-step3", { ...card, trace: stackTrace }, { step: 2, done: false }],
  ["stack-done", { ...card, trace: stackTrace }, { step: 3, done: true }],
  ["array", { title: "Reverse with two pointers", language: "JavaScript", lines: REV, notes: [], trace: revTrace }, { step: 1, done: false }],
  ["tree", { title: "Build a search tree", language: "Python", lines: BST, notes: [], trace: bstTrace }, { step: 3, done: false }],
  ["graph", { title: "Breadth-first search", language: "Python", lines: BFS, notes: [], trace: bfsTrace }, { step: 2, done: false }],
  ["list", { title: "Insert at the head", language: "Python", lines: LIST, notes: [], trace: listTrace }, { step: 2, done: false }],
];

it("writes the code contact sheet", async () => {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    for (const [name, data, frame] of SHEETS) {
      const s = codeSvg(data, frame, 1);
      const html = `<!doctype html><html><body style="margin:0;background:#FCFBF7;color:#2A2C5A"><div id="d" style="display:inline-block;padding:12px">${s.svg}</div></body></html>`;
      writeFileSync(join(OUT, `${name}.html`), html);
      await page.setContent(html);
      await page.locator("#d").screenshot({ path: join(OUT, `${name}.png`) });
    }
  } finally {
    await browser.close();
  }
});
