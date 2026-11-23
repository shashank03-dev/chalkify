import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      // svg2pdf.js "main" is a UMD build that breaks under Node; bundlers already pick the ES build.
      { find: /^svg2pdf\.js$/, replacement: r("./node_modules/svg2pdf.js/dist/svg2pdf.es.js") },
      { find: /^@contracts\/(.*)$/, replacement: r("./contracts/$1") },
      { find: /^@\/(.*)$/, replacement: r("./src/$1") },
    ],
  },
  test: {
    include: ["tests/unit/**/*.test.{ts,tsx}", "tests/auth/**/*.test.ts"],
    environment: "node",
    testTimeout: 20_000,
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}", "workers/**/*.ts", "contracts/**/*.ts"],
      exclude: ["src/app/**", "**/*.d.ts"],
      reporter: ["text-summary", "html"],
    },
  },
});
