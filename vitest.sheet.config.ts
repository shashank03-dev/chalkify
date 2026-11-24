// Doodle contact sheet (PNG for eyeballing): kept out of `pnpm test`, run with `pnpm sheet:doodles`.
import { defineConfig } from "vitest/config";
import base from "./vitest.config";

export default defineConfig({ ...base, test: { ...base.test, include: ["tests/sheet/**/*.sheet.ts"], testTimeout: 120_000, coverage: { enabled: false } } });
