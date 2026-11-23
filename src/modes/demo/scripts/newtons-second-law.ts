import type { DemoScript } from "./types";
import { ev } from "./types";

const L = "demo_newton";

export const NEWTONS_SECOND_LAW: DemoScript = {
  id: "newtons-second-law",
  title: "Newton's second law",
  subject: "physics",
  grade: 9,
  topicMap: {
    lecture_id: L, subject: "physics", grade: 9,
    nodes: [
      {
        id: "fbd", title: "Forces on a block on a ramp", keyterms: ["block", "incline", "ramp", "gravity", "normal force", "friction"], prerequisites: [], formula: null, diagram_type: "free_body",
        candidate: { component: "cmp_free_body_block", version: "1.0.0", params: { angle_deg: 25, show_friction: true } },
        definition: { text: "A free-body diagram shows every force acting on one object.", simplified: "Draw the object, then an arrow for each push or pull on it.", source: null, paraphrase: true },
      },
      {
        id: "n2l", title: "Newton's second law", keyterms: ["force", "mass", "acceleration", "newton"], prerequisites: ["fbd"], formula: "F = m \\cdot a", diagram_type: "formula",
        candidate: null,
        definition: { text: "The net force on a body equals its mass multiplied by its acceleration.", simplified: "Push harder and it speeds up faster; heavier things need a bigger push.", source: null, paraphrase: true },
      },
    ],
  },
  events: [
    ev(L, 0, 3200, "Good morning everyone. Today we are doing Newton's second law.", ["normal speech, no drawing"]),
    ev(L, 3600, 700, "Okay.", ["stage 0: segment under 1.5 s is dropped"]),
    ev(L, 5000, 4200, "Imagine a block resting on a ramp, an incline at about twenty five degrees.", ["component match: free-body block", "commit or ghost"]),
    ev(L, 10000, 2600, "Sir, why doesn't the block just slide down?", ["edge 7: student question rejected by voice check, teacher presses D"], { speaker_id: null, voice_score: 0.28 }),
    ev(L, 13500, 3800, "Good question. Gravity pulls the block straight down, its weight is m g.", ["step say-terms: gravity/mg (only after A opt-in)"]),
    ev(L, 18000, 2500, "Dekho, yeh normal force hai, samjhe?", ["edge 5: code-mixed segment skipped"], { language: "hi" }),
    ev(L, 21000, 4300, "The ramp pushes back with the normal force, and friction acts up the slope.", ["step say-terms: normal/friction, skip-ahead when animated"]),
    ev(L, 26000, 3000, "Quiet at the back please, gravity is still acting.", ["edge 12: overlapping speech gives preview only"], { overlap: true, voice_score: 0.6 }),
    ev(L, 30000, 4500, "So force equals mass times acceleration. F equals m times a.", ["formula placement with meaning cards ordered by x"]),
    ev(L, 35500, 3000, "mumble mumble the uh", ["low ASR confidence dropped"], { asr_confidence: 0.31 }),
    ev(L, 39500, 5200, "Again, F equals m a. If you double the force, you double the acceleration.", ["F2: repetition with addition -> update in place, zero confusion"]),
    ev(L, 46000, 3600, "Force equals mass times acceleration, okay?", ["F2: identical repeat 1"]),
    ev(L, 50500, 2600, "Does everyone get this?", ["F2 signal (a): teacher cue phrase"]),
    ev(L, 54000, 3900, "Let me explain again. Force equals mass times acceleration.", ["F2: identical repeat 2 + cue"]),
    ev(L, 59000, 3700, "Force is mass times acceleration, see, it's simple.", ["F2: identical repeat 3 -> simplified ghost offered once"]),
  ],
};
