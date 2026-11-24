import { z } from "zod";
import { defineComponent } from "../schema";
import { angleArc, arrow, circle, ellipse, line, path, rect, text } from "../svg";
import { FORCE } from "../design";

const rad = (d: number) => (d * Math.PI) / 180;

/** The A6 reference component. */
export const freeBodyBlock = defineComponent({
  id: "cmp_free_body_block", version: "1.0.0", title: "Block on incline: free-body diagram", subject: ["physics"], grade: [9, 10],
  tags: ["force", "friction", "normal", "incline", "gravity", "weight", "free body", "newton", "mass", "acceleration"],
  params: z.object({
    angle_deg: z.number().min(0).max(60).default(25),
    labels: z.object({ gravity: z.string().default("mg"), normal: z.string().default("N"), friction: z.string().default("f") }).default({ gravity: "mg", normal: "N", friction: "f" }),
    show_friction: z.boolean().default(true),
  }),
  steps: [
    { id: "s1", reveal: ["incline", "block"], say: ["block", "slope", "incline"] },
    { id: "s2", reveal: ["arrow_gravity"], say: ["gravity", "weight", "mg"], frames: 10 },
    { id: "s3", reveal: ["arrow_normal", "arrow_friction"], say: ["normal", "friction"], frames: 12 },
  ],
  bbox: { w: 640, h: 420 },
  embedding_text: "block on inclined plane with gravity, normal and friction forces",
  render: ({ angle_deg, labels, show_friction }) => {
    const a = rad(angle_deg), L = 520, x0 = 60, y0 = 380;
    const top = [x0 + L * Math.cos(a), y0 - L * Math.sin(a)];
    const t = 0.5, bx = x0 + L * t * Math.cos(a), by = y0 - L * t * Math.sin(a);
    const ux = Math.cos(a), uy = -Math.sin(a), nx = -Math.sin(a), ny = -Math.cos(a); // along slope, normal
    const s = 72, c = [bx + (nx * s) / 2, by + (ny * s) / 2];
    const corner = (i: number, j: number) => `${(bx + ux * (i * s - s / 2) + nx * j * s).toFixed(1)} ${(by + uy * (i * s - s / 2) + ny * j * s).toFixed(1)}`;
    // A near-zero angle is a block on a flat table: draw just the hatched floor, no ramp wedge or angle arc.
    const flat = angle_deg < 1;
    const groundRight = (flat ? x0 + 420 : top[0]) + 14;
    const ground: string[] = [line(x0 - 36, y0, groundRight, y0, 4)];
    for (let gx = x0 - 30; gx < groundRight - 10; gx += 20) ground.push(line(gx, y0, gx - 14, y0 + 16, 2));
    return [
      {
        id: "incline",
        svg:
          (flat ? "" : path(`M${x0} ${y0} L${top[0].toFixed(1)} ${y0} L${top[0].toFixed(1)} ${top[1].toFixed(1)} Z`, "rgba(127,127,140,0.09)", 5)) +
          ground.join("") +
          (flat ? "" : angleArc(x0, y0, 66, 0, -a, `${Math.round(angle_deg)}°`)),
      },
      {
        id: "block",
        svg:
          path(`M${corner(0, 0)} L${corner(1, 0)} L${corner(1, 1)} L${corner(0, 1)} Z`, "rgba(127,127,140,0.18)", 5) +
          text(c[0], c[1] + 8, "m", 26),
        // The block's centre dot anchors the force vectors.
      },
      { id: "arrow_gravity", svg: arrow(c[0], c[1], c[0], c[1] + 132, 6, 20, FORCE.gravity) + text(c[0] + 30, c[1] + 132, labels.gravity, 24, "start", FORCE.gravity) },
      { id: "arrow_normal", svg: arrow(c[0], c[1], c[0] + nx * 124, c[1] + ny * 124, 6, 20, FORCE.normal) + text(c[0] + nx * 150, c[1] + ny * 150, labels.normal, 24, "middle", FORCE.normal) },
      { id: "arrow_friction", svg: show_friction ? arrow(c[0], c[1], c[0] + ux * 116, c[1] + uy * 116, 6, 20, FORCE.friction) + text(c[0] + ux * 140, c[1] + uy * 140 - 6, labels.friction, 24, "middle", FORCE.friction) : "" },
    ];
  },
});

export const circuitSimple = defineComponent({
  id: "cmp_circuit_simple", version: "1.0.0", title: "Simple circuit: battery, resistor, bulb", subject: ["physics"], grade: [7, 8, 9, 10],
  tags: ["circuit", "battery", "resistor", "bulb", "current", "voltage", "ohm", "resistance", "electricity"],
  params: z.object({ voltage: z.number().default(9), resistance: z.number().default(3), show_bulb: z.boolean().default(true) }),
  steps: [
    { id: "s1", reveal: ["battery", "wires"], say: ["battery", "cell", "wire", "circuit"] },
    { id: "s2", reveal: ["resistor", "bulb"], say: ["resistor", "resistance", "bulb", "load"], frames: 8 },
    { id: "s3", reveal: ["current"], say: ["current", "flows", "electrons", "ohm"], frames: 12 },
  ],
  bbox: { w: 520, h: 360 },
  embedding_text: "simple electric circuit with battery resistor and bulb showing current flow",
  render: ({ voltage, resistance, show_bulb }) => [
    { id: "battery", svg: line(60, 150, 100, 150, 4) + line(48, 170, 112, 170, 4) + line(60, 190, 100, 190, 4) + text(150, 178, `${voltage} V`, 20, "start") },
    { id: "wires", svg: path("M80 150 L80 50 L460 50 L460 310 L80 310 L80 190") },
    { id: "resistor", svg: `<rect x="200" y="36" width="100" height="28" fill="var(--color-paper, #FCFBF7)" stroke="currentColor" stroke-width="3"/>` + text(250, 24, `${resistance} Ω`, 20) },
    { id: "bulb", svg: show_bulb ? circle(460, 180, 30, "var(--color-paper, #FCFBF7)") + path("M440 160 L480 200 M480 160 L440 200", "none", 2) : "" },
    { id: "current", svg: arrow(320, 80, 420, 80, 3) + text(370, 108, `I = ${+(voltage / Math.max(resistance, 1e-9)).toFixed(2)} A`, 18) },
  ],
});

export const bohrAtom = defineComponent({
  id: "cmp_bohr_atom", version: "1.0.0", title: "Atom: Bohr model", subject: ["chemistry", "physics"], grade: [8, 9, 10],
  tags: ["atom", "bohr", "electron", "proton", "neutron", "nucleus", "shell", "orbit", "valence"],
  params: z.object({ symbol: z.string().max(3).default("C"), protons: z.number().int().min(1).max(36).default(6), electrons: z.number().int().min(0).max(36).default(6) }),
  steps: [
    { id: "s1", reveal: ["nucleus"], say: ["nucleus", "proton", "neutron", "centre"] },
    { id: "s2", reveal: ["shells"], say: ["shell", "orbit", "energy level"], frames: 8 },
    { id: "s3", reveal: ["electrons"], say: ["electron", "electrons", "valence"], frames: 16 },
  ],
  bbox: { w: 420, h: 420 },
  embedding_text: "bohr model of an atom with nucleus and electron shells",
  render: ({ symbol, protons, electrons }) => {
    const caps = [2, 8, 8, 18];
    const fill: number[] = [];
    let left = electrons;
    for (const cap of caps) { if (left <= 0) break; fill.push(Math.min(cap, left)); left -= cap; }
    const shells = fill.map((_, i) => circle(210, 210, 70 + i * 45, "none", 2)).join("");
    const es = fill.map((k, i) => Array.from({ length: k }, (_, j) => {
      const t = (2 * Math.PI * j) / k - Math.PI / 2, r = 70 + i * 45;
      return circle(210 + r * Math.cos(t), 210 + r * Math.sin(t), 7, "currentColor", 1);
    }).join("")).join("");
    return [
      { id: "nucleus", svg: circle(210, 210, 34, "var(--color-accent, #FFB020)") + text(210, 218, `${symbol} ${protons}p`, 18) },
      { id: "shells", svg: shells },
      { id: "electrons", svg: es },
    ];
  },
});

const MOLECULES: Record<string, { atoms: [string, number, number][]; bonds: [number, number, number][] }> = {
  H2O: { atoms: [["O", 200, 140], ["H", 110, 220], ["H", 290, 220]], bonds: [[0, 1, 1], [0, 2, 1]] },
  CO2: { atoms: [["C", 200, 160], ["O", 80, 160], ["O", 320, 160]], bonds: [[0, 1, 2], [0, 2, 2]] },
  CH4: { atoms: [["C", 200, 160], ["H", 200, 50], ["H", 90, 200], ["H", 310, 200], ["H", 200, 270]], bonds: [[0, 1, 1], [0, 2, 1], [0, 3, 1], [0, 4, 1]] },
  NH3: { atoms: [["N", 200, 130], ["H", 100, 220], ["H", 200, 250], ["H", 300, 220]], bonds: [[0, 1, 1], [0, 2, 1], [0, 3, 1]] },
  O2: { atoms: [["O", 140, 160], ["O", 260, 160]], bonds: [[0, 1, 2]] },
};

export const moleculeBallStick = defineComponent({
  id: "cmp_molecule_ball_stick", version: "1.0.0", title: "Molecule: ball-and-stick", subject: ["chemistry"], grade: [8, 9, 10, 11],
  tags: ["molecule", "bond", "covalent", "water", "carbon dioxide", "methane", "ammonia", "oxygen", "atoms", "ball and stick"],
  params: z.object({ formula: z.enum(["H2O", "CO2", "CH4", "NH3", "O2"]).default("H2O") }),
  steps: [
    { id: "s1", reveal: ["atoms"], say: ["atom", "atoms", "oxygen", "hydrogen", "carbon"] },
    { id: "s2", reveal: ["bonds"], say: ["bond", "bonds", "share", "covalent"], frames: 10 },
  ],
  bbox: { w: 400, h: 320 },
  embedding_text: "ball and stick model of a small molecule with atoms and covalent bonds",
  render: ({ formula }) => {
    const m = MOLECULES[formula];
    const bonds = m.bonds.map(([a, b, k]) => {
      const [, x1, y1] = m.atoms[a], [, x2, y2] = m.atoms[b];
      const dx = -(y2 - y1), dy = x2 - x1, l = Math.hypot(dx, dy) || 1, o = k === 2 ? 5 : 0;
      return line(x1 + (dx / l) * o, y1 + (dy / l) * o, x2 + (dx / l) * o, y2 + (dy / l) * o) + (k === 2 ? line(x1 - (dx / l) * o, y1 - (dy / l) * o, x2 - (dx / l) * o, y2 - (dy / l) * o) : "");
    }).join("");
    const atoms = m.atoms.map(([s, x, y]) => circle(x, y, s === "H" ? 22 : 34, "var(--color-paper, #FCFBF7)") + text(x, y + 8, s, 22)).join("");
    return [{ id: "bonds", svg: bonds }, { id: "atoms", svg: atoms }];
  },
});

export const titration = defineComponent({
  id: "cmp_titration", version: "1.0.0", title: "Titration setup", subject: ["chemistry"], grade: [10, 11, 12],
  tags: ["titration", "burette", "conical flask", "indicator", "acid", "base", "neutralisation", "end point", "pipette"],
  params: z.object({ titrant: z.string().default("NaOH"), analyte: z.string().default("HCl"), indicator: z.string().default("phenolphthalein") }),
  steps: [
    { id: "s1", reveal: ["stand", "burette"], say: ["burette", "stand", "titrant"] },
    { id: "s2", reveal: ["flask"], say: ["flask", "conical", "analyte", "acid"] },
    { id: "s3", reveal: ["drop"], say: ["indicator", "end point", "colour", "drop"], frames: 12 },
  ],
  bbox: { w: 380, h: 520 },
  embedding_text: "acid base titration apparatus with burette conical flask and indicator",
  render: ({ titrant, analyte, indicator }) => [
    { id: "stand", svg: line(60, 30, 60, 490, 4) + line(30, 490, 200, 490, 5) + line(60, 120, 170, 120, 3) },
    { id: "burette", svg: rect(160, 30, 30, 260) + path("M160 290 L175 330 L190 290") + text(250, 120, titrant, 20, "start") },
    { id: "flask", svg: path("M155 370 L155 400 L105 480 L245 480 L195 400 L195 370") + text(250, 450, analyte, 20, "start") },
    { id: "drop", svg: ellipse(175, 350, 5, 8, "var(--color-accent, #FFB020)", 1) + text(175, 512, indicator, 16) },
  ],
});

export const cellDiagram = defineComponent({
  id: "cmp_cell_diagram", version: "1.0.0", title: "Cell diagram", subject: ["biology"], grade: [8, 9, 10],
  tags: ["cell", "nucleus", "membrane", "cytoplasm", "mitochondria", "cell wall", "chloroplast", "plant", "animal", "organelle"],
  params: z.object({ kind: z.enum(["animal", "plant"]).default("animal") }),
  steps: [
    { id: "s1", reveal: ["membrane"], say: ["cell", "membrane", "cell wall", "boundary"] },
    { id: "s2", reveal: ["nucleus"], say: ["nucleus", "dna", "control"] },
    { id: "s3", reveal: ["organelles"], say: ["mitochondria", "organelle", "chloroplast", "cytoplasm"], frames: 10 },
  ],
  bbox: { w: 520, h: 380 },
  embedding_text: "labelled animal or plant cell with membrane nucleus and organelles",
  render: ({ kind }) => [
    { id: "membrane", svg: (kind === "plant" ? rect(30, 30, 460, 320) + rect(44, 44, 432, 292, "none", 2) : ellipse(260, 190, 230, 160)) + text(kind === "plant" ? 470 : 440, 26, kind === "plant" ? "cell wall" : "membrane", 18, "end") },
    { id: "nucleus", svg: circle(250, 180, 48, "none") + circle(258, 172, 14, "currentColor", 1) + text(250, 252, "nucleus", 18) },
    { id: "organelles", svg: ellipse(380, 140, 40, 18) + path("M350 140 q10 -10 20 0 t20 0 t20 0", "none", 2) + text(380, 112, "mitochondria", 16) + (kind === "plant" ? ellipse(130, 260, 36, 16, "var(--color-success, #1FA971)") + text(130, 300, "chloroplast", 16) : "") },
  ],
});

export const waterCycle = defineComponent({
  id: "cmp_water_cycle", version: "1.0.0", title: "Water cycle", subject: ["biology", "physics"], grade: [5, 6, 7, 8],
  tags: ["water cycle", "evaporation", "condensation", "precipitation", "collection", "rain", "cloud", "sun"],
  params: z.object({}),
  steps: [
    { id: "s1", reveal: ["sea", "sun"], say: ["sea", "ocean", "sun", "heat"] },
    { id: "s2", reveal: ["evaporation"], say: ["evaporation", "evaporates", "vapour"], frames: 12 },
    { id: "s3", reveal: ["cloud"], say: ["condensation", "cloud", "condenses"], frames: 10 },
    { id: "s4", reveal: ["rain"], say: ["precipitation", "rain", "falls"], frames: 12 },
    { id: "s5", reveal: ["runoff"], say: ["collection", "runoff", "river", "back"] },
  ],
  bbox: { w: 640, h: 420 },
  embedding_text: "water cycle with evaporation condensation precipitation and collection",
  render: () => [
    { id: "sea", svg: path("M20 360 q40 -20 80 0 t80 0 t80 0 t80 0", "none") + text(120, 400, "sea", 20) },
    { id: "sun", svg: circle(80, 80, 34, "var(--color-accent, #FFB020)") },
    { id: "evaporation", svg: arrow(160, 330, 220, 170) + text(150, 250, "evaporation", 18, "end") },
    { id: "cloud", svg: path("M260 120 q20 -50 70 -30 q30 -40 80 -10 q50 0 40 40 q10 40 -40 40 l-140 0 q-40 -10 -10 -40 Z") + text(340, 60, "condensation", 18) },
    { id: "rain", svg: line(330, 190, 320, 220, 2) + line(370, 190, 360, 220, 2) + line(410, 190, 400, 220, 2) + arrow(450, 180, 500, 290) + text(520, 240, "precipitation", 18, "start") },
    { id: "runoff", svg: path("M640 300 L500 320 Q420 340 360 360") + arrow(380, 352, 340, 362) + text(560, 360, "collection", 18) },
  ],
});
