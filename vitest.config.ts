import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^@contracts\/(.*)$/, replacement: r("./contracts/$1") },
      { find: /^@\/(.*)$/, replacement: r("./src/$1") },
    ],
  },
  test: {
    include: ["tests/unit/**/*.test.{ts,tsx}"],
    environment: "node",
    testTimeout: 20_000,
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/app/**", "**/*.d.ts"],
      reporter: ["text-summary", "html"],
      // The voice board is held to full coverage.
      thresholds: {
        "src/board/**": { statements: 100, branches: 100, functions: 100, lines: 100 },
        "src/server/**": { statements: 100, branches: 100, functions: 100, lines: 100 },
        "src/canvas/animation/**": { statements: 100, branches: 100, functions: 100, lines: 100 },
        "src/canvas/handwriting/**": { statements: 100, branches: 100, functions: 100, lines: 100 },
        "src/library/doodles/**": { statements: 100, branches: 100, functions: 100, lines: 100 },
        "src/demo/**": { statements: 100, branches: 100, functions: 100, lines: 100 },
        "src/playback/**": { statements: 100, branches: 100, functions: 100, lines: 100 },
        "src/setup/**": { statements: 100, branches: 100, functions: 100, lines: 100 },
        "src/site/**": { statements: 100, branches: 100, functions: 100, lines: 100 },
        "src/auth/**": { statements: 100, branches: 100, functions: 100, lines: 100 },
        "src/account/**": { statements: 100, branches: 100, functions: 100, lines: 100 },
        "src/proxy.ts": { statements: 100, branches: 100, functions: 100, lines: 100 },
      },
    },
  },
});
