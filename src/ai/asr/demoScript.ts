// Built-in scripted lecture for /demo (Newton's laws, grade 9). Exercises commit, ghost, update,
// a joke, a student question, a correction, code-mixed speech and an off-script aside.
import type { TopicMap } from "@contracts/types";
import type { DemoScript } from "./demo";

export interface DemoBundle { script: DemoScript; topicMap: TopicMap }

export const DEMO_TOPIC_MAP: TopicMap = {
  lecture_id: "demo",
  subject: "physics",
  grade: 9,
  nodes: [
    { id: "fbd", title: "Free body diagram", keyterms: ["free body diagram", "normal force", "gravity", "weight", "friction"], prerequisites: [], formula: null, diagram_type: "free_body", candidate: { component: "cmp_free_body_block", version: "1.0.0", params: { angle_deg: 0, show_friction: false } }, definition: null },
    { id: "newton2", title: "Newton's second law", keyterms: ["newton's second law", "net force", "acceleration", "mass"], prerequisites: ["fbd"], formula: "F = ma", diagram_type: "equation", candidate: { component: "cmp_formula_card", version: "1.0.0", params: { tex: "F = ma" } }, definition: null },
    { id: "incline", title: "Inclined plane", keyterms: ["inclined plane", "ramp", "slope angle", "components"], prerequisites: ["fbd"], formula: "mg\\sin\\theta", diagram_type: "incline", candidate: { component: "cmp_free_body_block", version: "1.0.0", params: { angle_deg: 30, show_friction: true } }, definition: null },
    { id: "newton3", title: "Newton's third law", keyterms: ["newton's third law", "action", "reaction", "equal and opposite"], prerequisites: [], formula: null, diagram_type: "pair", candidate: { component: "cmp_force_pair", version: "1.0.0", params: {} }, definition: null },
  ],
};

export const DEMO_SCRIPT: DemoScript = {
  id: "newtons-laws",
  title: "Newton's laws",
  lines: [
    { gapMs: 400, durationMs: 2600, text: "Good morning everyone, settle down, let's take attendance first" },
    { gapMs: 1600, durationMs: 3200, text: "Let's draw a free body diagram of a block resting on the table, with gravity pulling it down" },
    { gapMs: 1600, durationMs: 2800, text: "Now the normal force from the table acts upward on the block" },
    { gapMs: 1600, durationMs: 2400, text: "Funny story, my cat once sat on my physics notes all weekend" },
    { gapMs: 1600, durationMs: 2600, text: "Sir, can you show friction on the free body diagram too?", speakerId: "student", voice: 0.31 },
    { gapMs: 1600, durationMs: 2800, text: "Good question, let's add friction to the free body diagram" },
    { gapMs: 1600, durationMs: 3000, text: "So the net force equals mass times acceleration, that is Newton's second law" },
    { gapMs: 1600, durationMs: 2600, text: "Ise dhyan se samjho, yeh bahut important hai", language: "hi", confidence: 0.42 },
    { gapMs: 1600, durationMs: 2600, text: "No wait, I mean the net force is the vector sum of all forces" },
    { gapMs: 1600, durationMs: 3000, text: "Every action has an equal and opposite reaction, this is Newton's third law" },
    { gapMs: 1600, durationMs: 2800, text: "By the way the canteen is serving pasta today" },
  ],
};

export const DEMO_BUNDLES: DemoBundle[] = [{ script: DEMO_SCRIPT, topicMap: DEMO_TOPIC_MAP }];
