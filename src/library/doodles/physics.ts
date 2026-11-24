import type { Doodle, Prim } from "./engine";

const r1 = (v: number) => Math.round(v * 10) / 10;
const K = 0.5523;

/** A tilted ellipse as four cubic curves (rotation keeps bezier control points exact). */
function orbit(cx: number, cy: number, rx: number, ry: number, deg: number): string {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const u = [[rx, 0], [rx, ry * K], [rx * K, ry], [0, ry], [-rx * K, ry], [-rx, ry * K], [-rx, 0], [-rx, -ry * K], [-rx * K, -ry], [0, -ry], [rx * K, -ry], [rx, -ry * K], [rx, 0]];
  const p = u.map(([x, y]) => `${r1(cx + x * c - y * s)} ${r1(cy + x * s + y * c)}`);
  return `M${p[0]} C${p[1]} ${p[2]} ${p[3]} C${p[4]} ${p[5]} ${p[6]} C${p[7]} ${p[8]} ${p[9]} C${p[10]} ${p[11]} ${p[12]} Z`;
}
function electron(cx: number, cy: number, rx: number, ry: number, deg: number, t: number): Prim {
  const a = (deg * Math.PI) / 180, x = rx * Math.cos(t), y = ry * Math.sin(t);
  return ["c", r1(cx + x * Math.cos(a) - y * Math.sin(a)), r1(cy + x * Math.sin(a) + y * Math.cos(a)), 11, { f: "blue" }];
}

/** Bar-magnet field loops: leave the N face, bulge out, come back into the S face. */
function fieldLoop(reach: number, top: number, y0: number): string {
  return `M160 ${y0} C${reach} ${y0} ${reach} ${top} 280 ${top} C${560 - reach} ${top} ${560 - reach} ${y0} 400 ${y0}`;
}

const head = (x: number, y: number, dir: "r" | "d" | "l" | "u"): string =>
  dir === "r" ? `M${x - 14} ${y - 8} L${x} ${y} L${x - 14} ${y + 8}` : dir === "l" ? `M${x + 14} ${y - 8} L${x} ${y} L${x + 14} ${y + 8}`
    : dir === "d" ? `M${x - 8} ${y - 14} L${x} ${y} L${x + 8} ${y - 14}` : `M${x - 8} ${y + 14} L${x} ${y} L${x + 8} ${y + 14}`;

const ceiling = (x0: number, x1: number, y: number): Prim[] => {
  const ticks: string[] = [];
  for (let x = x0 + 16; x < x1; x += 28) ticks.push(`M${x} ${y} L${x - 14} ${y - 16}`);
  return [["l", x0, y, x1, y, { w: "bold" }], ["p", ticks.join(" "), { w: "thin" }]];
};

export const PHYSICS: Doodle[] = [
  {
    id: "atom", title: "Atom", tags: ["atom", "electron", "nucleus", "proton", "neutron", "orbit", "physics", "chemistry"], w: 440, h: 440,
    parts: [
      { id: "shells", label: "electron shells", at: [220, 160], draw: [["p", orbit(220, 220, 190, 62, 0), { w: "thin" }], ["p", orbit(220, 220, 190, 62, 60), { w: "thin" }], ["p", orbit(220, 220, 190, 62, 120), { w: "thin" }]] },
      { id: "nucleus", label: "nucleus", draw: [["c", 208, 210, 15, { f: "red" }], ["c", 234, 208, 15], ["c", 222, 232, 15, { f: "red" }], ["c", 198, 236, 15], ["c", 244, 234, 15, { f: "red" }]] },
      { id: "electrons", label: "electrons", at: [410, 220], draw: [electron(220, 220, 190, 62, 0, 0), electron(220, 220, 190, 62, 60, 2.3), electron(220, 220, 190, 62, 120, 4.2)] },
    ],
  },
  {
    id: "magnet", title: "Bar magnet and field lines", tags: ["magnet", "magnetic field", "field lines", "poles", "north", "south", "physics"], w: 560, h: 360,
    parts: [
      { id: "north_pole", label: "north pole", draw: [["r", 160, 150, 120, 60, { w: "bold", f: "red" }], ["t", 220, 193, "N", 36]] },
      { id: "south_pole", label: "south pole", draw: [["r", 280, 150, 120, 60, { w: "bold", f: "blue" }], ["t", 340, 193, "S", 36]] },
      {
        id: "field_lines", label: "field lines", at: [280, 80], draw: [
          ["p", `${fieldLoop(100, 110, 168)} ${fieldLoop(60, 80, 160)} ${fieldLoop(24, 40, 154)}`, { w: "thin" }],
          ["p", `${fieldLoop(100, 250, 192)} ${fieldLoop(60, 280, 200)} ${fieldLoop(24, 320, 206)}`, { w: "thin" }],
          ["p", `${head(288, 110, "r")} ${head(288, 80, "r")} ${head(288, 40, "r")} ${head(288, 250, "r")} ${head(288, 280, "r")} ${head(288, 320, "r")}`, { w: "thin" }],
        ],
      },
    ],
  },
  {
    id: "magnet-compass", title: "Bar magnet and compass", tags: ["compass", "magnet", "needle", "north", "magnetism", "navigation", "physics"], w: 540, h: 300,
    parts: [
      { id: "magnet", label: "bar magnet", draw: [["r", 30, 122, 110, 56, { w: "bold", f: "red" }], ["t", 85, 162, "N", 32], ["r", 140, 122, 110, 56, { w: "bold", f: "blue" }], ["t", 195, 162, "S", 32]] },
      { id: "compass", label: "compass", draw: [["c", 410, 150, 92, { w: "bold" }], ["c", 410, 150, 78, { w: "thin" }], ["p", "M410 72 L410 86 M410 214 L410 228 M332 150 L346 150 M474 150 L488 150", { w: "thin" }]] },
      { id: "needle", label: "needle", draw: [["p", "M342 150 L410 138 L410 162 Z", { f: "red" }], ["p", "M478 150 L410 138 L410 162 Z"], ["c", 410, 150, 5, { f: "ink" }]] },
    ],
  },
  {
    id: "circuit", title: "Simple circuit", tags: ["circuit", "electricity", "battery", "bulb", "switch", "wire", "current", "physics"], w: 520, h: 400,
    parts: [
      { id: "wires", label: "wires", at: [440, 230], draw: [["p", "M80 182 L80 104 L246 104 M274 104 L440 104 L440 360 L316 360 M234 360 L80 360 L80 280"]] },
      { id: "battery", label: "battery", draw: [["r", 70, 182, 20, 8, { w: "thin" }], ["r", 55, 190, 50, 90, { w: "bold", f: "green" }], ["t", 80, 228, "+", 28], ["t", 80, 268, "−", 28]] },
      { id: "bulb", label: "bulb", draw: [["c", 260, 58, 34, { f: "amber" }], ["r", 246, 92, 28, 22, { w: "bold" }], ["p", "M252 92 L252 66 L258 56 L262 66 L268 56 L268 92", { w: "thin" }], ["p", "M260 16 L260 4 M220 36 L210 28 M300 36 L310 28", { w: "thin", c: "amber" }]] },
      { id: "switch", label: "switch", draw: [["c", 234, 360, 7, { f: "ink" }], ["c", 316, 360, 7, { f: "ink" }], ["l", 234, 360, 304, 322, { w: "bold" }]] },
    ],
  },
  {
    id: "battery", title: "Battery cell", tags: ["battery", "cell", "voltage", "terminal", "positive", "negative", "electricity", "physics"], w: 300, h: 480,
    parts: [
      { id: "casing", label: "casing", at: [210, 330], draw: [["r", 90, 100, 120, 345, { w: "bold" }], ["r", 90, 100, 120, 110, { w: "thin", f: "amber" }]] },
      { id: "positive_terminal", label: "positive terminal (+)", draw: [["r", 125, 70, 50, 30, { w: "bold" }], ["t", 150, 180, "+", 56]] },
      { id: "negative_terminal", label: "negative terminal (−)", draw: [["l", 100, 456, 200, 456, { w: "bold" }], ["t", 150, 400, "−", 56]] },
    ],
  },
  {
    id: "light-bulb", title: "Light bulb", tags: ["light bulb", "bulb", "filament", "electricity", "light", "idea", "physics"], w: 320, h: 450,
    parts: [
      { id: "glass", label: "glass bulb", draw: [["p", "M160 60 Q260 60 260 170 Q260 230 205 280 L205 330 L115 330 L115 280 Q60 230 60 170 Q60 60 160 60 Z", { w: "bold", f: "amber" }]] },
      { id: "filament", label: "filament", draw: [["p", "M135 330 L140 220 M185 330 L180 220", { w: "thin" }], ["p", "M140 220 Q147 200 154 220 Q161 240 166 220 Q172 200 180 220"]] },
      { id: "base", label: "screw base", draw: [["r", 115, 330, 90, 74, { w: "bold" }], ["p", "M115 350 L205 358 M115 370 L205 378 M115 390 L205 398", { w: "thin" }], ["p", "M140 404 Q160 440 180 404 Z", { f: "ink" }]] },
      { id: "light", label: "light", at: [274, 56], draw: [["p", "M160 40 L160 10 M70 80 L46 56 M250 80 L274 56 M40 170 L10 170 M280 170 L310 170", { w: "bold", c: "amber" }]] },
    ],
  },
  {
    id: "resistor", title: "Resistor", tags: ["resistor", "resistance", "ohm", "colour code", "electricity", "circuit", "physics"], w: 520, h: 220,
    parts: [
      { id: "leads", label: "leads", at: [60, 110], draw: [["p", "M20 110 L140 110 M380 110 L500 110", { w: "bold" }]] },
      { id: "body", label: "body", at: [300, 80], draw: [["p", "M160 76 Q140 76 140 110 Q140 144 160 144 L360 144 Q380 144 380 110 Q380 76 360 76 Z", { w: "bold" }]] },
      { id: "bands", label: "colour bands", draw: [["r", 180, 76, 20, 68, { w: "thin", f: "red" }], ["r", 220, 76, 20, 68, { w: "thin", f: "red" }], ["r", 260, 76, 20, 68, { w: "thin", f: "ink" }], ["r", 330, 76, 16, 68, { w: "thin", f: "amber" }]] },
    ],
  },
  {
    id: "lever", title: "Lever", tags: ["lever", "fulcrum", "effort", "load", "simple machine", "moment", "physics"], w: 560, h: 320,
    parts: [
      { id: "beam", label: "beam", at: [400, 162], draw: [["p", "M40 176 L520 156 L520 172 L40 192 Z", { w: "bold" }]] },
      { id: "fulcrum", label: "fulcrum", draw: [["p", "M250 184 L205 290 L295 290 Z", { w: "bold" }], ["l", 20, 292, 540, 292, { w: "thin" }]] },
      { id: "load", label: "load", draw: [["r", 60, 104, 80, 70, { w: "bold", f: "red" }]] },
      { id: "effort", label: "effort", draw: [["l", 490, 40, 490, 132, { w: "bold", c: "blue" }], ["p", "M476 124 L490 150 L504 124 Z", { f: "blue", c: "blue" }]] },
    ],
  },
  {
    id: "pulley", title: "Pulley", tags: ["pulley", "rope", "wheel", "load", "effort", "simple machine", "tension", "physics"], w: 360, h: 520,
    parts: [
      { id: "support", label: "support", draw: [...ceiling(60, 300, 30), ["l", 180, 30, 180, 124]] },
      { id: "wheel", label: "wheel", draw: [["c", 180, 130, 44, { w: "bold" }], ["c", 180, 130, 32, { w: "thin" }], ["c", 180, 130, 6, { f: "ink" }]] },
      { id: "rope", label: "rope", at: [224, 300], draw: [["p", "M136 330 L136 130 C136 71 224 71 224 130 L224 420"]] },
      { id: "load", label: "load", draw: [["r", 96, 330, 80, 80, { w: "bold", f: "amber" }]] },
      { id: "effort", label: "effort (pull)", draw: [["l", 224, 430, 224, 486, { w: "bold", c: "blue" }], ["p", "M210 478 L224 504 L238 478 Z", { f: "blue", c: "blue" }]] },
    ],
  },
  {
    id: "inclined-plane", title: "Inclined plane", tags: ["inclined plane", "ramp", "slope", "incline", "simple machine", "angle", "physics"], w: 560, h: 330,
    parts: [
      { id: "ground", label: "ground", at: [480, 302], draw: [["l", 20, 302, 540, 302], ["p", "M60 302 L46 318 M110 302 L96 318 M160 302 L146 318 M210 302 L196 318 M260 302 L246 318 M310 302 L296 318 M360 302 L346 318 M410 302 L396 318 M460 302 L446 318 M510 302 L496 318", { w: "thin" }]] },
      { id: "ramp", label: "ramp", at: [520, 200], draw: [["p", "M40 300 L520 300 L520 100 Z", { w: "bold", f: "amber" }]] },
      { id: "block", label: "block", draw: [["p", "M248 214 L312 187 L285 122 L221 149 Z", { w: "bold", f: "red" }]] },
      { id: "angle", label: "angle θ", draw: [["p", "M112 300 Q114 284 106 273", { w: "thin" }], ["t", 134, 292, "θ", 26]] },
    ],
  },
  {
    id: "spring", title: "Spring with mass", tags: ["spring", "hooke's law", "extension", "elastic", "mass", "weight", "oscillation", "physics"], w: 300, h: 520,
    parts: [
      { id: "support", label: "support", draw: ceiling(40, 260, 30) },
      { id: "spring", label: "spring", draw: [["p", "M150 30 L150 60 L100 80 L200 110 L100 140 L200 170 L100 200 L200 230 L100 260 L200 290 L150 310 L150 330"]] },
      { id: "mass", label: "mass", draw: [["r", 95, 330, 110, 90, { w: "bold", f: "blue" }], ["t", 150, 388, "m", 36]] },
      { id: "weight", label: "weight", draw: [["l", 150, 430, 150, 488, { w: "bold", c: "red" }], ["p", "M136 480 L150 506 L164 480 Z", { f: "red", c: "red" }]] },
    ],
  },
  {
    id: "pendulum", title: "Pendulum", tags: ["pendulum", "swing", "oscillation", "period", "bob", "physics"], w: 440, h: 460,
    parts: [
      { id: "support", label: "support", draw: [...ceiling(100, 340, 30), ["c", 220, 30, 6, { f: "ink" }]] },
      { id: "string", label: "string", draw: [["l", 220, 30, 319, 376, { w: "thin" }], ["l", 220, 30, 220, 400, { w: "thin" }]] },
      { id: "bob", label: "bob", draw: [["c", 327, 403, 28, { w: "bold", f: "red" }]] },
      { id: "swing", label: "swing path", at: [160, 420], draw: [["p", "M113 403 Q220 433 327 403", { w: "thin" }], ["c", 113, 403, 28, { w: "thin" }]] },
    ],
  },
  {
    id: "prism", title: "Prism splitting light", tags: ["prism", "light", "spectrum", "rainbow", "refraction", "dispersion", "physics"], w: 560, h: 330,
    parts: [
      { id: "prism", label: "glass prism", at: [180, 220], draw: [["p", "M280 50 L420 290 L140 290 Z", { w: "bold" }]] },
      { id: "white_light", label: "white light", at: [80, 201], draw: [["l", 20, 215, 210, 170, { w: "bold" }], ["l", 210, 170, 350, 170, { w: "thin" }]] },
      {
        id: "spectrum", label: "spectrum", at: [540, 210], draw: [
          ["l", 350, 170, 540, 140, { w: "bold", c: "red" }], ["l", 352, 174, 540, 168, { w: "bold", c: "amber" }], ["l", 354, 178, 540, 196, { w: "bold", c: "green" }],
          ["l", 356, 182, 540, 224, { w: "bold", c: "cyan" }], ["l", 358, 186, 540, 252, { w: "bold", c: "blue" }], ["l", 360, 190, 540, 280, { w: "bold", c: "violet" }],
        ],
      },
    ],
  },
  {
    id: "lens-rays", title: "Convex lens and rays", tags: ["lens", "convex", "focus", "focal point", "rays", "refraction", "optics", "physics"], w: 600, h: 340,
    parts: [
      { id: "principal_axis", label: "principal axis", at: [60, 170], draw: [["l", 20, 170, 580, 170, { w: "thin" }]] },
      { id: "lens", label: "convex lens", at: [300, 40], draw: [["p", "M300 40 Q350 170 300 300 Q250 170 300 40 Z", { w: "bold" }]] },
      { id: "rays", label: "light rays", at: [100, 90], draw: [["p", "M30 90 L300 90 L540 210 M30 250 L300 250 L540 130", { c: "red" }], ["p", `${head(160, 90, "r")} ${head(160, 250, "r")}`, { c: "red" }]] },
      { id: "focus", label: "focal point", draw: [["c", 460, 170, 7, { f: "ink" }], ["t", 460, 214, "F", 28]] },
    ],
  },
  {
    id: "wave", title: "Wave", tags: ["wave", "crest", "trough", "wavelength", "amplitude", "sound", "light", "physics"], w: 610, h: 340,
    parts: [
      { id: "axis", label: "rest position", at: [580, 170], draw: [["l", 20, 170, 590, 170, { w: "thin" }]] },
      { id: "wave", label: "wave", at: [130, 110], draw: [["p", "M40 170 Q100 10 160 170 Q220 330 280 170 Q340 10 400 170 Q460 330 520 170", { w: "bold", c: "blue" }]] },
      { id: "crest", label: "crest", at: [100, 90], draw: [["c", 100, 90, 7, { f: "ink" }], ["c", 340, 90, 7, { f: "ink" }]] },
      { id: "trough", label: "trough", at: [460, 250], draw: [["c", 220, 250, 7, { f: "ink" }], ["c", 460, 250, 7, { f: "ink" }]] },
      { id: "wavelength", label: "wavelength", at: [220, 40], draw: [["p", "M100 30 L100 74 M340 30 L340 74", { w: "thin" }], ["l", 100, 40, 340, 40], ["p", `${head(100, 40, "l")} ${head(340, 40, "r")}`]] },
      { id: "amplitude", label: "amplitude", at: [580, 130], draw: [["l", 352, 90, 596, 90, { w: "thin" }], ["l", 580, 90, 580, 170], ["p", `${head(580, 90, "u")} ${head(580, 170, "d")}`]] },
    ],
  },
  {
    id: "thermometer", title: "Thermometer", tags: ["thermometer", "temperature", "heat", "degrees", "measure", "physics"], w: 260, h: 500,
    parts: [
      { id: "tube", label: "glass tube", at: [110, 120], draw: [["p", "M110 422 L110 70 Q110 40 130 40 Q150 40 150 70 L150 422", { w: "bold" }]] },
      { id: "bulb", label: "bulb", draw: [["c", 130, 452, 36, { w: "bold", f: "red" }]] },
      { id: "column", label: "liquid column", draw: [["r", 122, 180, 16, 250, { w: "thin", f: "red" }]] },
      { id: "scale", label: "scale", at: [176, 220], draw: [["p", "M156 100 L176 100 M156 140 L170 140 M156 180 L176 180 M156 220 L170 220 M156 260 L176 260 M156 300 L170 300 M156 340 L176 340", { w: "thin" }], ["t", 212, 108, "100°", 20], ["t", 206, 268, "50°", 20], ["t", 200, 348, "0°", 20]] },
    ],
  },
];
