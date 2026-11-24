import type { Doodle, Prim } from "./engine";

// DNA rungs follow the strands exactly: each strand is a run of quadratic curves, x = 150 ± 280·t(1 − t).
const rungs: Prim[] = [];
for (let k = 0; k < 3; k++) for (const t of [0.2, 0.4, 0.6, 0.8]) {
  const y = 20 + 170 * (k + t), d = 280 * t * (1 - t) - 6;
  rungs.push(["l", 150 - d, y, 150, y, { w: "bold", c: "amber" }], ["l", 150, y, 150 + d, y, { w: "bold", c: "green" }]);
}

export const BIOLOGY: Doodle[] = [
  {
    id: "plant-cell", title: "Plant cell", tags: ["cell", "plant", "organelle", "photosynthesis", "biology"], w: 520, h: 380,
    parts: [
      { id: "cell_wall", label: "cell wall", draw: [["p", "M48 24 L472 24 Q496 24 496 48 L496 332 Q496 356 472 356 L48 356 Q24 356 24 332 L24 48 Q24 24 48 24 Z", { w: "bold" }]] },
      { id: "membrane", label: "cell membrane", draw: [["p", "M58 40 L462 40 Q480 40 480 58 L480 322 Q480 340 462 340 L58 340 Q40 340 40 322 L40 58 Q40 40 58 40 Z", { w: "thin" }]] },
      { id: "vacuole", label: "vacuole", draw: [["p", "M215 170 Q222 122 292 126 Q368 122 388 172 Q402 230 358 258 Q300 282 242 264 Q200 240 215 170 Z", { f: "cyan" }]] },
      { id: "nucleus", label: "nucleus", draw: [["c", 120, 118, 44], ["c", 130, 110, 12, { f: "ink" }], ["p", "M96 128 Q104 120 110 132 Q116 142 124 134", { w: "thin" }]] },
      {
        id: "chloroplast", label: "chloroplast", draw: [
          ["e", 112, 270, 40, 19, { f: "green" }], ["l", 98, 261, 98, 279, { w: "thin" }], ["l", 112, 258, 112, 282, { w: "thin" }], ["l", 126, 261, 126, 279, { w: "thin" }],
          ["e", 418, 96, 36, 17, { f: "green" }], ["l", 405, 88, 405, 104, { w: "thin" }], ["l", 418, 85, 418, 107, { w: "thin" }], ["l", 431, 88, 431, 104, { w: "thin" }],
          ["e", 430, 284, 34, 16, { f: "green" }], ["l", 418, 277, 418, 291, { w: "thin" }], ["l", 430, 274, 430, 294, { w: "thin" }], ["l", 442, 277, 442, 291, { w: "thin" }],
        ],
      },
      { id: "mitochondria", label: "mitochondria", at: [304, 78], draw: [["e", 262, 78, 42, 19], ["p", "M228 78 Q236 66 244 78 Q252 90 260 78 Q268 66 276 78 Q284 90 294 78", { w: "thin" }], ["e", 292, 312, 36, 16], ["p", "M264 312 Q271 302 278 312 Q285 322 292 312 Q299 302 306 312 Q313 322 320 312", { w: "thin" }]] },
    ],
  },
  {
    id: "heart", title: "Human heart", tags: ["heart", "blood", "circulation", "atrium", "ventricle", "organ", "biology"], w: 460, h: 510,
    parts: [
      { id: "right_atrium", label: "right atrium", draw: [["p", "M75 250 Q70 205 120 200 L215 200 L215 288 L82 290 Q76 270 75 250 Z", { f: "blue" }]] },
      { id: "left_atrium", label: "left atrium", draw: [["p", "M228 200 L330 200 Q375 205 372 250 L368 288 L228 288 Z", { f: "red" }]] },
      { id: "right_ventricle", label: "right ventricle", draw: [["p", "M82 290 L215 288 L222 490 Q150 460 108 385 Q82 340 82 290 Z", { f: "blue" }]] },
      { id: "left_ventricle", label: "left ventricle", draw: [["p", "M228 288 L368 288 Q372 365 322 425 Q278 475 222 490 Z", { f: "red" }]] },
      { id: "septum", label: "septum", draw: [["p", "M215 200 L228 200 L228 288 L222 490 L215 288 Z", { w: "thin", f: "ink" }]] },
      { id: "vena_cava", label: "vena cava", draw: [["p", "M95 40 L95 205 L135 200 L135 40 Z", { f: "blue" }], ["e", 115, 40, 20, 7]] },
      { id: "aorta", label: "aorta", draw: [["p", "M200 205 L200 90 Q202 40 255 40 Q305 40 310 90 L310 130 L282 130 L282 92 Q280 70 255 70 Q232 70 232 92 L232 205 Z", { f: "red" }], ["p", "M232 46 L226 18 M255 40 L255 12 M278 46 L286 18", { w: "bold" }]] },
      { id: "pulmonary_artery", label: "pulmonary artery", draw: [["p", "M240 205 L240 160 Q240 140 262 140 L420 140 L420 166 L272 166 Q268 168 268 180 L268 205 Z", { f: "blue" }]] },
    ],
  },
  {
    id: "animal-cell", title: "Animal cell", tags: ["cell", "animal", "organelle", "nucleus", "biology"], w: 500, h: 380,
    parts: [
      { id: "membrane", label: "cell membrane", draw: [["p", "M60 190 Q50 90 160 60 Q260 30 360 60 Q460 90 450 200 Q445 300 340 330 Q240 355 140 325 Q55 295 60 190 Z", { w: "bold" }]] },
      { id: "nucleus", label: "nucleus", at: [176, 180], draw: [["c", 230, 180, 54, { f: "violet" }]] },
      { id: "nucleolus", label: "nucleolus", draw: [["c", 242, 172, 16, { f: "ink" }]] },
      { id: "mitochondria", label: "mitochondria", draw: [["e", 365, 140, 38, 18, { f: "amber" }], ["p", "M333 140 Q340 128 348 140 Q356 152 364 140 Q372 128 380 140 Q388 152 398 140", { w: "thin" }], ["e", 150, 270, 36, 17, { f: "amber" }], ["p", "M120 270 Q127 259 134 270 Q141 281 148 270 Q155 259 162 270 Q169 281 180 270", { w: "thin" }]] },
      { id: "golgi", label: "golgi body", draw: [["p", "M300 246 Q330 230 362 246 M296 262 Q330 244 366 262 M300 278 Q330 262 362 278"]] },
      { id: "ribosomes", label: "ribosomes", at: [112, 212], draw: [["c", 120, 140, 4, { f: "ink" }], ["c", 140, 118, 4, { f: "ink" }], ["c", 392, 212, 4, { f: "ink" }], ["c", 300, 92, 4, { f: "ink" }], ["c", 112, 212, 4, { f: "ink" }], ["c", 250, 300, 4, { f: "ink" }], ["c", 196, 88, 4, { f: "ink" }]] },
    ],
  },
  {
    id: "lungs", title: "Lungs", tags: ["lungs", "breathing", "respiration", "trachea", "bronchi", "organ", "biology"], w: 480, h: 440,
    parts: [
      { id: "trachea", label: "trachea", draw: [["p", "M222 20 L222 150 M258 20 L258 150"], ["p", "M222 45 L258 45 M222 70 L258 70 M222 95 L258 95 M222 120 L258 120", { w: "thin" }]] },
      { id: "right_lung", label: "right lung", draw: [["p", "M205 172 Q130 150 95 220 Q60 300 70 380 Q120 410 212 395 Q225 300 218 205 Q215 182 205 172 Z", { w: "bold", f: "red" }]] },
      { id: "left_lung", label: "left lung", draw: [["p", "M275 172 Q350 150 385 220 Q420 300 410 380 Q360 410 268 395 Q262 362 288 342 Q262 322 262 205 Q265 182 275 172 Z", { w: "bold", f: "red" }]] },
      { id: "bronchi", label: "bronchi", draw: [["p", "M240 150 L180 200 L150 255 M180 200 L192 265 M240 150 L300 200 L330 255 M300 200 L288 265"], ["p", "M150 255 L135 280 M150 255 L158 285 M330 255 L345 280 M330 255 L322 285", { w: "thin" }]] },
      { id: "diaphragm", label: "diaphragm", draw: [["p", "M40 420 Q240 370 440 420", { w: "bold" }]] },
    ],
  },
  {
    id: "eye", title: "Human eye", tags: ["eye", "vision", "sight", "lens", "retina", "pupil", "organ", "biology"], w: 520, h: 360,
    parts: [
      { id: "sclera", label: "sclera", draw: [["c", 290, 180, 140, { w: "bold" }]] },
      { id: "cornea", label: "cornea", draw: [["p", "M172 100 Q110 180 172 260"]] },
      { id: "iris", label: "iris", draw: [["p", "M176 112 L196 110 L200 150 L188 152 Z", { f: "blue" }], ["p", "M176 248 L196 250 L200 210 L188 208 Z", { f: "blue" }]] },
      { id: "pupil", label: "pupil", draw: [["p", "M186 158 Q180 180 186 202", { w: "thin" }]] },
      { id: "lens", label: "lens", draw: [["e", 220, 180, 22, 46], ["p", "M212 150 Q206 180 212 210", { w: "thin" }]] },
      { id: "retina", label: "retina", draw: [["p", "M300 52 Q430 66 424 180 Q430 294 300 308", { w: "bold", c: "red" }]] },
      { id: "optic_nerve", label: "optic nerve", draw: [["p", "M426 160 L508 148 M426 200 L508 212"], ["p", "M440 172 L505 166 M440 188 L505 194", { w: "thin" }]] },
    ],
  },
  {
    id: "brain", title: "Human brain", tags: ["brain", "lobes", "nervous system", "cerebrum", "cerebellum", "organ", "biology"], w: 520, h: 400,
    parts: [
      { id: "frontal_lobe", label: "frontal lobe", draw: [["p", "M90 228 Q60 120 170 68 Q210 55 250 57 Q240 120 230 185 Q180 195 130 215 Q105 222 90 228 Z", { f: "amber" }], ["p", "M118 122 Q150 100 170 130 Q190 160 160 170 M112 178 Q140 160 152 192 M190 82 Q220 100 205 130", { w: "thin" }]] },
      { id: "parietal_lobe", label: "parietal lobe", draw: [["p", "M250 57 Q320 55 380 80 Q395 150 400 210 Q360 195 330 190 Q280 185 230 185 Q240 120 250 57 Z"], ["p", "M280 90 Q310 110 290 140 Q270 160 300 170 M340 100 Q362 130 350 162", { w: "thin" }]] },
      { id: "occipital_lobe", label: "occipital lobe", draw: [["p", "M380 80 Q440 110 455 180 Q455 230 420 255 Q405 240 400 210 Q395 150 380 80 Z", { f: "amber" }], ["p", "M410 130 Q432 160 415 192", { w: "thin" }]] },
      { id: "temporal_lobe", label: "temporal lobe", draw: [["p", "M130 215 Q180 195 230 185 Q280 185 330 190 Q360 195 400 210 Q405 240 420 255 Q380 285 300 290 Q200 295 150 270 Q110 250 130 215 Z"], ["p", "M190 240 Q230 225 260 245 Q290 262 330 240 M170 266 Q210 272 240 266", { w: "thin" }]] },
      { id: "cerebellum", label: "cerebellum", draw: [["p", "M330 292 Q380 282 425 262 Q472 290 442 330 Q400 350 352 332 Q320 315 330 292 Z", { f: "violet" }], ["p", "M350 302 Q390 302 430 286 M346 316 Q390 322 440 306", { w: "thin" }]] },
      { id: "brain_stem", label: "brain stem", draw: [["p", "M300 292 Q322 330 310 390 L345 390 Q345 340 338 302"]] },
    ],
  },
  {
    id: "neuron", title: "Neuron", tags: ["neuron", "nerve cell", "nervous system", "axon", "dendrite", "synapse", "biology"], w: 580, h: 300,
    parts: [
      { id: "cell_body", label: "cell body", draw: [["p", "M70 150 Q70 100 115 105 Q160 100 160 150 Q162 195 115 195 Q68 196 70 150 Z", { w: "bold", f: "amber" }]] },
      { id: "nucleus", label: "nucleus", draw: [["c", 114, 150, 16, { f: "ink" }]] },
      { id: "dendrites", label: "dendrites", draw: [["p", "M80 120 L42 80 L20 86 M42 80 L36 50 M76 176 L36 214 L14 210 M36 214 L42 246 M115 105 L110 50 L90 30 M110 50 L132 28 M100 193 L95 250 L74 270 M95 250 L116 272"]] },
      { id: "axon", label: "axon", draw: [["l", 160, 150, 500, 150, { w: "bold" }]] },
      { id: "myelin_sheath", label: "myelin sheath", draw: [["e", 215, 150, 30, 14, { f: "violet" }], ["e", 290, 150, 30, 14, { f: "violet" }], ["e", 365, 150, 30, 14, { f: "violet" }], ["e", 440, 150, 30, 14, { f: "violet" }]] },
      { id: "axon_terminals", label: "axon terminals", draw: [["p", "M500 150 L540 110 L558 106 M540 110 L545 86 M500 150 L545 150 L563 140 M545 150 L563 162 M500 150 L540 192 L558 198 M540 192 L547 216"], ["c", 560, 105, 5, { f: "ink" }], ["c", 545, 84, 5, { f: "ink" }], ["c", 565, 139, 5, { f: "ink" }], ["c", 565, 163, 5, { f: "ink" }], ["c", 560, 199, 5, { f: "ink" }], ["c", 547, 218, 5, { f: "ink" }]] },
    ],
  },
  {
    id: "tooth", title: "Tooth", tags: ["tooth", "teeth", "enamel", "dentin", "pulp", "molar", "biology"], w: 360, h: 490,
    parts: [
      { id: "enamel", label: "enamel", draw: [["p", "M70 170 Q60 70 120 60 Q150 55 180 80 Q210 55 240 60 Q300 70 290 170 L270 170 Q275 95 235 85 Q205 82 180 100 Q155 82 125 85 Q85 95 90 170 Z", { w: "bold", f: "cyan" }]] },
      { id: "dentin", label: "dentin", draw: [["p", "M70 170 Q74 215 86 255 M290 170 Q286 215 274 255", { w: "bold" }]] },
      { id: "pulp", label: "pulp", draw: [["p", "M130 175 Q180 160 230 175 Q232 230 222 270 Q215 350 212 430 L204 430 Q198 340 180 295 Q162 340 156 430 L148 430 Q145 350 138 270 Q128 230 130 175 Z", { f: "red" }]] },
      { id: "root", label: "root", at: [98, 380], draw: [["p", "M86 255 Q92 330 105 400 Q115 450 125 460 Q145 470 155 440 Q165 360 180 300 Q195 360 205 440 Q215 470 235 460 Q248 440 258 400 Q268 330 274 255", { w: "bold" }]] },
      { id: "gum", label: "gum", draw: [["p", "M10 240 Q50 222 86 255 L96 340 L10 340 Z", { w: "thin", f: "red" }], ["p", "M274 255 Q310 222 350 240 L350 340 L264 340 Z", { w: "thin", f: "red" }]] },
    ],
  },
  {
    id: "dna", title: "DNA double helix", tags: ["dna", "double helix", "gene", "genetics", "base pairs", "biology"], w: 300, h: 550,
    parts: [
      { id: "strand_a", label: "strand A", at: [220, 105], draw: [["p", "M150 20 Q290 105 150 190 Q10 275 150 360 Q290 445 150 530", { w: "bold" }]] },
      { id: "strand_b", label: "strand B", at: [80, 105], draw: [["p", "M150 20 Q10 105 150 190 Q290 275 150 360 Q10 445 150 530", { w: "bold" }]] },
      { id: "base_pairs", label: "base pairs", draw: rungs },
    ],
  },
  {
    id: "flower", title: "Flower", tags: ["flower", "plant", "petal", "pollination", "reproduction", "biology"], w: 400, h: 520,
    parts: [
      { id: "stem", label: "stem", draw: [["p", "M200 515 Q192 410 200 300", { w: "bold" }]] },
      { id: "leaf", label: "leaf", draw: [["p", "M197 430 Q140 380 100 402 Q140 450 197 440 Z", { f: "green" }], ["p", "M197 435 Q150 415 115 405", { w: "thin" }]] },
      { id: "sepal", label: "sepal", draw: [["p", "M200 300 Q158 302 138 266 Q178 274 200 292 Z", { f: "green" }], ["p", "M200 300 Q242 302 262 266 Q222 274 200 292 Z", { f: "green" }]] },
      { id: "petal", label: "petal", draw: [["p", "M172 286 Q140 160 200 104 Q260 160 228 286 Z", { f: "red" }], ["p", "M190 292 Q96 284 74 160 Q150 170 194 282 Z", { f: "red" }], ["p", "M210 292 Q304 284 326 160 Q250 170 206 282 Z", { f: "red" }]] },
      { id: "pistil", label: "pistil", draw: [["e", 200, 270, 18, 14], ["l", 200, 256, 200, 172], ["e", 200, 164, 13, 8, { f: "ink" }]] },
      { id: "stamen", label: "stamen", draw: [["p", "M190 276 L150 196 M210 276 L250 196 M194 276 L172 180 M206 276 L228 180", { w: "thin" }], ["e", 148, 190, 9, 6, { f: "ink" }], ["e", 252, 190, 9, 6, { f: "ink" }], ["e", 170, 174, 8, 6, { f: "ink" }], ["e", 230, 174, 8, 6, { f: "ink" }]] },
    ],
  },
  {
    id: "leaf", title: "Leaf", tags: ["leaf", "plant", "photosynthesis", "veins", "stomata", "biology"], w: 520, h: 330,
    parts: [
      { id: "blade", label: "leaf blade", draw: [["p", "M70 170 Q200 0 470 170 Q200 340 70 170 Z", { w: "bold", f: "green" }]] },
      { id: "midrib", label: "midrib", draw: [["l", 70, 170, 455, 170]] },
      { id: "veins", label: "veins", draw: [["p", "M130 170 Q160 140 186 124 M130 170 Q160 200 186 216 M200 170 Q235 130 268 112 M200 170 Q235 210 268 228 M270 170 Q305 136 340 124 M270 170 Q305 204 340 216 M340 170 Q370 150 400 142 M340 170 Q370 190 400 198", { w: "thin" }]] },
      { id: "petiole", label: "petiole", draw: [["p", "M14 182 Q40 172 70 170", { w: "bold" }]] },
      { id: "stomata", label: "stomata", draw: [["c", 452, 278, 44, { w: "thin" }], ["e", 440, 278, 11, 26, { f: "green" }], ["e", 464, 278, 11, 26, { f: "green" }], ["l", 380, 196, 418, 244, { w: "thin" }]] },
    ],
  },
  {
    id: "tree", title: "Tree", tags: ["tree", "plant", "roots", "trunk", "branches", "biology"], w: 420, h: 520,
    parts: [
      { id: "trunk", label: "trunk", draw: [["p", "M185 470 Q195 400 190 330 Q188 290 195 260 L225 260 Q232 290 230 330 Q225 400 240 470 Z", { w: "bold", f: "amber" }]] },
      { id: "roots", label: "roots", draw: [["l", 40, 470, 380, 470, { w: "thin" }], ["p", "M190 470 Q150 482 110 500 M202 470 Q196 492 182 510 M228 470 Q262 486 302 500 M216 470 Q226 494 242 512"]] },
      { id: "branches", label: "branches", draw: [["p", "M205 262 L160 190 L130 160 M160 190 L150 150 M215 262 L270 186 L300 160 M270 186 L272 145 M210 262 L212 150", { w: "bold" }]] },
      { id: "leaves", label: "leaves", draw: [["p", "M90 230 Q40 200 70 150 Q60 90 130 80 Q160 30 220 50 Q290 30 320 90 Q380 100 370 160 Q400 210 350 240 Q320 280 260 260 Q210 290 160 260 Q100 280 90 230 Z", { w: "bold", f: "green" }]] },
    ],
  },
  {
    id: "seed-germination", title: "Seed germination", tags: ["seed", "germination", "growth", "seedling", "plant", "biology"], w: 540, h: 400,
    parts: [
      { id: "soil", label: "soil", at: [40, 169], draw: [["p", "M20 170 Q270 160 520 170", { w: "bold" }], ["e", 170, 330, 6, 4, { w: "thin" }], ["e", 340, 380, 6, 4, { w: "thin" }], ["e", 510, 300, 5, 3, { w: "thin" }]] },
      { id: "seed_coat", label: "seed coat", draw: [["e", 90, 250, 42, 28, { f: "amber" }], ["p", "M56 250 Q90 232 124 250", { w: "thin" }], ["e", 270, 250, 40, 26, { f: "amber" }]] },
      { id: "radicle", label: "radicle (root)", at: [287, 330], draw: [["p", "M296 266 Q306 310 287 350 Q280 366 268 370"], ["p", "M450 170 Q458 270 446 380 M452 250 Q474 280 488 296 M450 300 Q428 322 414 336", { w: "thin" }]] },
      { id: "shoot", label: "shoot", draw: [["p", "M262 226 Q256 196 272 184 M450 172 Q444 120 452 70", { w: "bold" }]] },
      { id: "cotyledon", label: "cotyledon", draw: [["p", "M452 70 Q402 30 382 64 Q414 94 452 70 Z", { f: "green" }], ["p", "M452 70 Q502 30 522 64 Q490 94 452 70 Z", { f: "green" }]] },
      { id: "stages", label: "stages of growth", draw: [["p", "M146 250 L212 250 M200 242 L212 250 L200 258 M326 250 L404 250 M392 242 L404 250 L392 258"]] },
    ],
  },
];
