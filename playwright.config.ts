import { defineConfig, devices } from "@playwright/test";

// Next 16 allows one dev server per project folder, so e2e uses the normal dev port and reuses it when running.
const PORT = Number(process.env.E2E_PORT ?? 3000);

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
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
    env: { NEXT_PUBLIC_APP_URL: `http://localhost:${PORT}` },
  },
});
