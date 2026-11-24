// Evals hit the real Gemini API: kept out of `pnpm test`, run with `pnpm eval:decide`.
import { defineConfig, mergeConfig } from "vitest/config";
import base from "./vitest.config";

export default mergeConfig(base, defineConfig({ test: { include: ["tests/eval/**/*.eval.ts"], coverage: { enabled: false } } }));
