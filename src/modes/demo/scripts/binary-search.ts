import type { DemoScript } from "./types";
import { ev } from "./types";

const L = "demo_bsearch";

export const BINARY_SEARCH: DemoScript = {
  id: "binary-search",
  title: "Binary search",
  subject: "computer_science",
  grade: 10,
  topicMap: {
    lecture_id: L, subject: "computer_science", grade: 10,
    nodes: [
      {
        id: "bs", title: "Binary search", keyterms: ["binary search", "sorted", "middle", "half", "target", "log n"], prerequisites: [], formula: "\\log_2 n", diagram_type: "array",
        candidate: { component: "cmp_binary_search", version: "1.0.0", params: { values: [2, 5, 8, 12, 16, 23, 38, 56, 72, 91], target: 23 } },
        definition: { text: "Binary search finds a target in a sorted list by repeatedly halving the search range.", simplified: "Open the dictionary in the middle, then keep only the half your word is in.", source: null, paraphrase: true },
      },
      {
        id: "ls", title: "Linear vs binary search", keyterms: ["linear search", "compare", "steps"], prerequisites: ["bs"], formula: null, diagram_type: "concept_map",
        candidate: null, definition: null,
      },
    ],
  },
  events: [
    ev(L, 0, 3000, "Today we are learning binary search.", ["normal speech"]),
    ev(L, 3500, 5200, "Here is a sorted array: 2, 5, 8, 12, 16, 23, 38, 56, 72 and 91.", ["component match: binary search array"]),
    ev(L, 9500, 4100, "We look at the middle element and compare it with our target, 23.", ["step say-terms: middle/compare"]),
    ev(L, 14200, 1200, "Right.", ["stage 0: too short"]),
    ev(L, 16000, 4500, "23 is bigger than 16, so we throw away the left half.", ["step say-terms: half/throw away"]),
    ev(L, 21000, 2400, "What if the number is not in the list?", ["edge 7: student question, teacher presses D"], { speaker_id: null, voice_score: 0.22 }),
    ev(L, 24000, 3000, "and then we keep halving until", ["partial (not final) segment ignored"], { is_final: false }),
    ev(L, 27500, 4800, "Each step halves the range, so it takes about log n steps.", ["formula placement: log n"]),
    ev(L, 33000, 5600, "Compare that with linear search, which checks every element one by one, in a map of steps.", ["library miss -> dagre boxes and arrows, always a ghost, miss logged"]),
    ev(L, 39500, 4000, "By the way, the hackathon results come out on Friday.", ["rehearsal: off-script line, live mode takes over"]),
  ],
};
