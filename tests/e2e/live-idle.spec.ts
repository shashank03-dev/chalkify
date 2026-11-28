// Live: after 30 s of silence the speech socket sleeps (cost); the next sentence must wake it and still draw.
// Run with LIVE=1 on macOS (real Deepgram + Gemini).
import { expect, test } from "@playwright/test";
import { canSay, idleWav } from "./audio";

test.skip(!process.env.LIVE || !canSay, "live test: set LIVE=1 on macOS");

test.skip(({ browserName }) => browserName !== "chromium", "uses Chrome's fake audio file and its H.264 encoder");
test.use({
  permissions: ["microphone"],
  launchOptions: { args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${canSay ? idleWav() : ""}%noloop`] },
});

test("a quiet room puts speech-to-text to sleep, and the next sentence wakes it and draws", async ({ page }) => {
  test.setTimeout(120_000);
  const sockets: string[] = [];
  const log = (m: string) => process.stdout.write(`${m}\n`);
  const t0 = Date.now();
  page.on("websocket", (ws) => {
    if (!ws.url().includes("deepgram")) return;
    sockets.push(ws.url());
    const n = sockets.length;
    let sent = 0;
    log(`${((Date.now() - t0) / 1000).toFixed(1)}s socket ${n} opened`);
    ws.on("framesent", () => sent++);
    ws.on("framereceived", (f) => { const p = String(f.payload); if (p.includes('"is_final":true') || p.includes("UtteranceEnd")) log(`${((Date.now() - t0) / 1000).toFixed(1)}s socket ${n} <- ${p.match(/"transcript":"([^"]*)"/)?.[1] ?? p.slice(0, 40)}`); });
    ws.on("close", () => log(`${((Date.now() - t0) / 1000).toFixed(1)}s socket ${n} closed after ${sent} frames sent`));
  });
  page.on("response", async (r) => { if (r.url().endsWith("/api/board/decide")) log(`${((Date.now() - t0) / 1000).toFixed(1)}s decide ${r.status()} ${(await r.text()).slice(0, 120)}`); });
  await page.goto("/board");
  await page.waitForFunction(() => !!(window as unknown as { __chalkEditor?: unknown }).__chalkEditor);
  await page.getByTestId("mic-toggle").click();

  const kinds = () => page.evaluate(() => {
    const ed = (window as unknown as { __chalkEditor: { getCurrentPageShapes(): { meta: Record<string, unknown> }[] } }).__chalkEditor;
    return ed.getCurrentPageShapes().filter((s) => s.meta.origin === "ai").map((s) => String(s.meta.ai_kind));
  });
  await expect.poll(kinds, { timeout: 20_000 }).toEqual(["note"]); // heading
  await expect(page.getByTestId("mic-status")).toHaveAttribute("data-status", "sleeping", { timeout: 45_000 });
  await expect.poll(kinds, { timeout: 30_000 }).toEqual(["note", "formula"]); // woke up and drew v = d/t
  expect(sockets.length).toBe(2); // one socket before the silence, a fresh one after
});
