import webVitals from "eslint-config-next/core-web-vitals";
import typescript from "eslint-config-next/typescript";

const config = [
  ...webVitals,
  ...typescript,
  { ignores: [".next/**", "node_modules/**", "coverage/**", "playwright-report/**", "test-results/**", "next-env.d.ts", ".agents/**", ".claude/**", "launch-video/**", "research_notes/**", "src/vendor/**"] },
  {
    rules: {
      "no-console": ["error", { allow: ["warn", "error"] }],
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  {
    // Stickers are tiny static SVGs drawn inside tldraw shapes; next/image adds nothing there.
    files: ["src/canvas/shapes/**"],
    rules: { "@next/next/no-img-element": "off" },
  },
];

export default config;
