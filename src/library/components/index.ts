import type { LibraryComponent } from "../schema";
import { coordinatePlane, numberLineV1, numberLineV2, triangleAngles, truthTable } from "./maths";
import { bohrAtom, cellDiagram, circuitSimple, freeBodyBlock, moleculeBallStick, titration, waterCycle } from "./science";
import { arrayList, binarySearch, binaryTree, flowchart, stackQueue } from "./cs";

/** Seed library: 16 components (17 versions), across the four launch subjects. */
export const SEED_COMPONENTS: LibraryComponent[] = [
  numberLineV1, numberLineV2, coordinatePlane, triangleAngles, truthTable,
  freeBodyBlock, circuitSimple, bohrAtom, moleculeBallStick, titration, cellDiagram, waterCycle,
  arrayList, binaryTree, stackQueue, flowchart, binarySearch,
];
