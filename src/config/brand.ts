// TODO(Chalkify): secure final domain (.app/.io, or buy .com) and run trademark checks [src/config/brand.ts]
// The product name lives only here. Everything else reads BRAND.
export const BRAND = {
  name: "Chalkify",
  nameSplit: 5, // "Chalk" | "ify" for the two-tone logo
  shortName: "Chalkify",
  domain: "chalkify.app",
  /** Where people write about privacy, their data and the terms. CONFIRM this inbox exists before launch. */
  contact: "hello@chalkify.app",
  tagline: "You talk. The board draws.",
  taglineShort: "Say it. See it.",
} as const;

export type Brand = typeof BRAND;
