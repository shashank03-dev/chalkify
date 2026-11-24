import type { Doodle } from "./engine";

export const CHEMISTRY: Doodle[] = [
  {
    id: "water-molecule", title: "Water molecule (H₂O)", tags: ["water", "h2o", "molecule", "oxygen", "hydrogen", "bond", "chemistry"], w: 440, h: 340,
    parts: [
      { id: "oxygen", label: "oxygen atom", draw: [["c", 220, 140, 70, { w: "bold", f: "red" }], ["t", 220, 157, "O", 48]] },
      { id: "hydrogen", label: "hydrogen atoms", at: [56, 250], draw: [["c", 100, 250, 44, { w: "bold", f: "blue" }], ["t", 100, 263, "H", 36], ["c", 340, 250, 44, { w: "bold", f: "blue" }], ["t", 340, 263, "H", 36]] },
      { id: "bonds", label: "covalent bonds", at: [290, 203], draw: [["l", 168, 187, 132, 220, { w: "bold" }], ["l", 272, 187, 308, 220, { w: "bold" }]] },
      { id: "bond_angle", label: "bond angle", at: [258, 300], draw: [["p", "M184 214 Q220 236 256 214", { w: "thin" }], ["t", 220, 300, "104.5°", 26]] },
      { id: "lone_pairs", label: "lone pairs", draw: [["c", 186, 52, 5, { f: "ink" }], ["c", 202, 46, 5, { f: "ink" }], ["c", 238, 46, 5, { f: "ink" }], ["c", 254, 52, 5, { f: "ink" }]] },
    ],
  },
  {
    id: "beaker", title: "Beaker", tags: ["beaker", "lab", "liquid", "volume", "glassware", "experiment", "chemistry"], w: 360, h: 440,
    parts: [
      { id: "glass", label: "glass beaker", at: [290, 300], draw: [["p", "M70 60 L70 380 Q70 410 100 410 L260 410 Q290 410 290 380 L290 60", { w: "bold" }]] },
      { id: "spout", label: "spout", draw: [["p", "M70 60 Q60 58 50 44", { w: "bold" }], ["l", 290, 60, 302, 54, { w: "bold" }]] },
      { id: "liquid", label: "liquid", draw: [["p", "M73 220 Q180 232 287 220 L287 380 Q287 406 260 406 L100 406 Q73 406 73 380 Z", { w: "thin", f: "cyan" }]] },
      { id: "scale", label: "volume marks", at: [70, 170], draw: [["p", "M70 120 L104 120 M70 170 L92 170 M70 220 L104 220 M70 270 L92 270 M70 320 L104 320", { w: "thin" }], ["t", 140, 128, "300", 20], ["t", 140, 228, "200", 20], ["t", 140, 328, "100", 20]] },
    ],
  },
  {
    id: "flask", title: "Conical flask", tags: ["flask", "conical flask", "erlenmeyer", "lab", "solution", "reaction", "chemistry"], w: 360, h: 460,
    parts: [
      { id: "neck", label: "neck", draw: [["e", 180, 40, 42, 9, { w: "bold" }], ["p", "M145 44 L145 170 M215 44 L215 170", { w: "bold" }]] },
      { id: "body", label: "body", at: [62, 400], draw: [["p", "M145 170 L50 400 Q40 425 70 425 L290 425 Q320 425 310 400 L215 170", { w: "bold" }]] },
      { id: "liquid", label: "solution", draw: [["p", "M92 300 L268 300 L306 400 Q314 420 290 420 L70 420 Q46 420 54 400 Z", { w: "thin", f: "green" }], ["c", 150, 362, 8, { w: "thin" }], ["c", 200, 338, 6, { w: "thin" }], ["c", 236, 382, 7, { w: "thin" }]] },
    ],
  },
  {
    id: "test-tube", title: "Test tube", tags: ["test tube", "lab", "sample", "reaction", "glassware", "chemistry"], w: 240, h: 480,
    parts: [
      { id: "rim", label: "rim", draw: [["l", 66, 40, 174, 40, { w: "bold" }]] },
      { id: "tube", label: "glass tube", at: [80, 160], draw: [["p", "M80 40 L80 380 Q80 444 120 444 Q160 444 160 380 L160 40", { w: "bold" }]] },
      { id: "liquid", label: "liquid", at: [157, 300], draw: [["p", "M83 260 L157 260 L157 380 Q157 440 120 440 Q83 440 83 380 Z", { w: "thin", f: "violet" }]] },
      { id: "bubbles", label: "gas bubbles", draw: [["c", 108, 324, 8, { w: "thin" }], ["c", 132, 356, 6, { w: "thin" }], ["c", 118, 292, 5, { w: "thin" }], ["c", 126, 214, 6, { w: "thin" }]] },
    ],
  },
  {
    id: "microscope", title: "Microscope", tags: ["microscope", "lens", "magnify", "cells", "lab", "biology", "slide"], w: 400, h: 500,
    parts: [
      { id: "eyepiece", label: "eyepiece", draw: [["r", 150, 30, 50, 40, { w: "bold" }]] },
      { id: "body_tube", label: "body tube", at: [140, 150], draw: [["r", 140, 70, 70, 170, { w: "bold" }]] },
      { id: "objective_lens", label: "objective lens", draw: [["p", "M155 240 L195 240 L188 290 L162 290 Z", { w: "bold" }], ["r", 166, 290, 18, 12, { w: "thin" }]] },
      { id: "stage", label: "stage and slide", at: [100, 338], draw: [["r", 90, 330, 200, 16, { w: "bold" }], ["r", 140, 322, 80, 8, { w: "thin", f: "cyan" }]] },
      { id: "arm", label: "arm", at: [300, 300], draw: [["p", "M210 100 Q310 130 310 260 Q310 340 285 420 L250 420 Q275 330 275 260 Q275 175 210 150 Z", { w: "bold", f: "violet" }]] },
      { id: "focus_knob", label: "focus knob", draw: [["c", 330, 200, 22, { w: "bold" }], ["c", 330, 200, 7, { f: "ink" }]] },
      { id: "mirror", label: "mirror", draw: [["e", 190, 390, 30, 11, { f: "cyan" }], ["l", 190, 401, 190, 420, { w: "thin" }]] },
      { id: "base", label: "base", draw: [["p", "M70 420 L330 420 L350 470 L50 470 Z", { w: "bold", f: "violet" }]] },
    ],
  },
  {
    id: "bunsen-burner", title: "Bunsen burner", tags: ["bunsen burner", "flame", "heat", "gas", "lab", "burner", "chemistry"], w: 300, h: 500,
    parts: [
      { id: "flame", label: "flame", at: [118, 150], draw: [["p", "M150 30 Q108 104 118 154 Q125 194 150 196 Q175 194 182 154 Q192 104 150 30 Z", { w: "bold", f: "blue" }]] },
      { id: "inner_cone", label: "inner cone", at: [162, 160], draw: [["p", "M150 100 Q135 140 138 170 Q142 190 150 190 Q158 190 162 170 Q165 140 150 100 Z", { w: "thin", f: "cyan" }]] },
      { id: "barrel", label: "barrel", draw: [["r", 125, 200, 50, 230, { w: "bold" }]] },
      { id: "air_hole", label: "air hole", draw: [["r", 118, 368, 64, 32, { w: "bold" }], ["c", 150, 384, 9, { f: "ink" }]] },
      { id: "gas_inlet", label: "gas inlet", draw: [["p", "M86 446 L20 446 M84 460 L20 460", { w: "bold" }]] },
      { id: "base", label: "base", at: [240, 470], draw: [["p", "M60 470 L240 470 L220 430 L80 430 Z", { w: "bold" }]] },
    ],
  },
];
