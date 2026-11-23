import { z } from "zod";
import { defineComponent } from "../schema";
import { arrow, circle, line, path, rect, text } from "../svg";

const values = (d: number[]) => z.array(z.union([z.number(), z.string()])).max(12).default(d);

export const arrayList = defineComponent({
  id: "cmp_array_list", version: "1.0.0", title: "Array / linked list", subject: ["computer_science"], grade: [9, 10, 11, 12],
  tags: ["array", "linked list", "index", "node", "pointer", "next", "element", "data structure"],
  params: z.object({ kind: z.enum(["array", "linked_list"]).default("array"), values: values([3, 7, 1, 9, 4]) }),
  steps: [
    { id: "s1", reveal: ["cells"], say: ["array", "list", "elements", "node"] },
    { id: "s2", reveal: ["links"], say: ["index", "pointer", "next", "points"], frames: 8 },
  ],
  bbox: { w: 640, h: 160 },
  embedding_text: "array of boxes with indices or linked list nodes with next pointers",
  render: ({ kind, values: vs }) => {
    const gap = kind === "array" ? 0 : 40, w = Math.min(80, (600 - gap * vs.length) / Math.max(vs.length, 1));
    const x = (i: number) => 20 + i * (w + gap);
    const cells = vs.map((v, i) => rect(x(i), 50, w, 56) + text(x(i) + w / 2, 86, String(v), 22)).join("");
    const links = kind === "array"
      ? vs.map((_, i) => text(x(i) + w / 2, 134, String(i), 16)).join("")
      : vs.map((_, i) => (i < vs.length - 1 ? arrow(x(i) + w, 78, x(i + 1) - 2, 78, 2) : text(x(i) + w + 22, 84, "∅", 20))).join("");
    return [{ id: "cells", svg: cells }, { id: "links", svg: links }];
  },
});

export const binaryTree = defineComponent({
  id: "cmp_binary_tree", version: "1.0.0", title: "Binary tree", subject: ["computer_science"], grade: [10, 11, 12],
  tags: ["binary tree", "tree", "root", "leaf", "child", "parent", "bst", "binary search tree", "traversal"],
  params: z.object({ values: values([8, 4, 12, 2, 6, 10, 14]), highlight: z.array(z.union([z.number(), z.string()])).default([]) }),
  steps: [
    { id: "s1", reveal: ["root"], say: ["root", "tree", "top"] },
    { id: "s2", reveal: ["children"], say: ["child", "children", "left", "right", "leaf"], frames: 12 },
  ],
  bbox: { w: 560, h: 320 },
  embedding_text: "binary tree with root and left right children in level order",
  render: ({ values: vs, highlight }) => {
    const pos = (i: number) => {
      const d = Math.floor(Math.log2(i + 1)), k = i + 1 - 2 ** d, slots = 2 ** d;
      return [(560 * (k + 0.5)) / slots, 50 + d * 90] as const;
    };
    const hl = new Set(highlight.map(String));
    const node = (i: number) => { const [x, y] = pos(i); return circle(x, y, 26, hl.has(String(vs[i])) ? "var(--color-accent, #FFB020)" : "var(--color-paper, #FCFBF7)") + text(x, y + 8, String(vs[i]), 20); };
    let kids = "";
    for (let i = 1; i < vs.length; i++) { const [x1, y1] = pos(Math.floor((i - 1) / 2)), [x2, y2] = pos(i); kids += line(x1, y1 + 26, x2, y2 - 26, 2); }
    for (let i = 1; i < vs.length; i++) kids += node(i);
    return [{ id: "root", svg: vs.length ? node(0) : "" }, { id: "children", svg: kids }];
  },
});

export const stackQueue = defineComponent({
  id: "cmp_stack_queue", version: "1.0.0", title: "Stack / queue", subject: ["computer_science"], grade: [9, 10, 11, 12],
  tags: ["stack", "queue", "push", "pop", "enqueue", "dequeue", "lifo", "fifo", "top", "front"],
  params: z.object({ kind: z.enum(["stack", "queue"]).default("stack"), values: values([1, 2, 3]) }),
  steps: [
    { id: "s1", reveal: ["container", "items"], say: ["stack", "queue", "items"] },
    { id: "s2", reveal: ["op"], say: ["push", "pop", "enqueue", "dequeue", "top", "front"], frames: 10 },
  ],
  bbox: { w: 420, h: 360 },
  embedding_text: "stack lifo with push pop or queue fifo with enqueue dequeue",
  render: ({ kind, values: vs }) => kind === "stack"
    ? [
        { id: "container", svg: path("M140 40 L140 330 L280 330 L280 40") },
        { id: "items", svg: vs.map((v, i) => rect(150, 280 - i * 52, 120, 44) + text(210, 310 - i * 52, String(v), 20)).join("") },
        { id: "op", svg: arrow(340, 60, 290, 270 - (vs.length - 1) * 52) + text(350, 50, "push / pop", 18, "start") },
      ]
    : [
        { id: "container", svg: line(20, 130, 400, 130) + line(20, 210, 400, 210) },
        { id: "items", svg: vs.map((v, i) => rect(40 + i * 70, 140, 60, 60) + text(70 + i * 70, 178, String(v), 20)).join("") },
        { id: "op", svg: arrow(30, 250, 30, 215) + text(30, 280, "dequeue", 16) + arrow(390, 90, 390, 125) + text(390, 76, "enqueue", 16) },
      ],
});

export const flowchart = defineComponent({
  id: "cmp_flowchart", version: "1.0.0", title: "Flowchart", subject: ["computer_science", "maths"], grade: [8, 9, 10, 11, 12],
  tags: ["flowchart", "algorithm", "process", "decision", "start", "end", "loop", "steps"],
  params: z.object({ steps: z.array(z.string()).min(1).max(5).default(["Start", "Read n", "n > 0 ?", "Print n", "End"]), decisionIndex: z.number().int().min(-1).default(2) }),
  steps: [
    { id: "s1", reveal: ["boxes"], say: ["start", "step", "process", "flowchart"] },
    { id: "s2", reveal: ["arrows"], say: ["then", "next", "decision", "if", "arrow"], frames: 10 },
  ],
  bbox: { w: 360, h: 520 },
  embedding_text: "flowchart of an algorithm with process boxes decision diamond and arrows",
  render: ({ steps, decisionIndex }) => {
    const y = (i: number) => 30 + i * 100;
    const boxes = steps.map((s, i) => (i === decisionIndex
      ? path(`M180 ${y(i)} L300 ${y(i) + 30} L180 ${y(i) + 60} L60 ${y(i) + 30} Z`)
      : i === 0 || i === steps.length - 1 ? `<rect x="80" y="${y(i)}" width="200" height="60" rx="30" fill="none" stroke="currentColor" stroke-width="3"/>` : rect(80, y(i), 200, 60)) + text(180, y(i) + 38, s, 18)).join("");
    const arrows = steps.slice(1).map((_, i) => arrow(180, y(i) + 60, 180, y(i + 1) - 2, 2)).join("");
    return [{ id: "boxes", svg: boxes }, { id: "arrows", svg: arrows }];
  },
});

export const binarySearch = defineComponent({
  id: "cmp_binary_search", version: "1.0.0", title: "Binary search on a sorted array", subject: ["computer_science"], grade: [9, 10, 11, 12],
  tags: ["binary search", "sorted", "array", "middle", "mid", "half", "low", "high", "search", "log n"],
  params: z.object({ values: z.array(z.number()).min(1).max(12).default([2, 5, 8, 12, 16, 23, 38, 56, 72, 91]), target: z.number().default(23) }),
  steps: [
    { id: "s1", reveal: ["array"], say: ["sorted", "array", "list"] },
    { id: "s2", reveal: ["mid"], say: ["middle", "mid", "compare"], frames: 8 },
    { id: "s3", reveal: ["half"], say: ["half", "discard", "right half", "left half", "throw away"], frames: 12 },
  ],
  bbox: { w: 640, h: 200 },
  embedding_text: "binary search on a sorted array comparing the middle element and halving the range",
  render: ({ values: vs, target }) => {
    const w = 600 / vs.length, x = (i: number) => 20 + i * w, mid = Math.floor((vs.length - 1) / 2);
    const goRight = target > vs[mid];
    return [
      { id: "array", svg: vs.map((v, i) => rect(x(i), 60, w, 50) + text(x(i) + w / 2, 94, String(v), 18) + text(x(i) + w / 2, 132, String(i), 14)).join("") },
      { id: "mid", svg: arrow(x(mid) + w / 2, 20, x(mid) + w / 2, 56, 3) + text(x(mid) + w / 2 + 30, 26, "mid", 18) },
      { id: "half", svg: (goRight ? line(x(0), 160, x(mid + 1), 160, 2) : line(x(mid), 160, x(vs.length), 160, 2)) + text(320, 190, `target ${target} ${target === vs[mid] ? "=" : goRight ? ">" : "<"} ${vs[mid]}`, 18) },
    ];
  },
});
