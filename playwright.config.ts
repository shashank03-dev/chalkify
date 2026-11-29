import { readFileSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

// e2e runs on its own port against the docker services (pnpm db:up), never the real database or storage:
// .env.e2e.local's values are handed to next dev, and Next never overrides a value already set.
// Next 16 allows one dev server per project folder: stop `pnpm dev` before running e2e.
const PORT = Number(process.env.E2E_PORT ?? 3100);
const e2eEnv = (() => {
  try {
    return Object.fromEntries(readFileSync(".env.e2e.local", "utf8").split("\n").flatMap((l) => { const m = /^([A-Z0-9_]+)=(.*)$/.exec(l); return m ? [[m[1]!, m[2]!]] : []; }));
  } catch {
    return {};
  }
})();

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  // Every spec runs as one signed-in test person (tests/e2e/auth.setup.ts); signed-out specs clear it themselves.
  globalSetup: "./tests/e2e/auth.setup.ts",
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure", storageState: "tests/e2e/.auth/user.json" },
  // Every mocked spec runs in Chrome, Firefox and Safari's engine (WebKit). Each browser gets a fake mic its own way:
  // Chrome by flags (and the permission), Firefox by prefs, WebKit has mock capture devices built in.
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"], permissions: ["microphone"], launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] } } },
    { name: "firefox", use: { ...devices["Desktop Firefox"], launchOptions: { firefoxUserPrefs: { "media.navigator.streams.fake": true, "media.navigator.permission.disabled": true } } } },
    { name: "webkit", use: { ...devices["Desktop Safari"], permissions: ["microphone"] } },
  ],
  webServer: {
    command: `pnpm next dev -p ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    env: { ...e2eEnv, NEXT_PUBLIC_APP_URL: `http://localhost:${PORT}`, BETTER_AUTH_URL: `http://localhost:${PORT}` },
  },
});
