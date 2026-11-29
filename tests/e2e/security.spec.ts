// The security policy (next.config.ts CSP) never blocks the app: every page, a board drawing a doodle and a formula
// with the mic on and recording, and Playback, with no policy violation; the headers are sent on every page.
import { expect, test } from "./fixtures";
import { aiShapes, draw, fakeDeepgram, mockRoutes, plan, say, startListening } from "./harness";
test("no page or board action breaks the security policy", async ({ page }) => {
  const seen: string[] = [];
  await page.addInitScript(() => { document.addEventListener("securitypolicyviolation", (e) => console.warn(`CSPV ${e.violatedDirective} ${e.blockedURI}`)); });
  page.on("console", (m) => { if (m.text().startsWith("CSPV") || /Content Security Policy/i.test(m.text())) seen.push(m.text()); });
  for (const p of ["/", "/sign-in", "/account", "/start"]) { await page.goto(p); await page.waitForTimeout(1500); }
  await fakeDeepgram(page);
  await mockRoutes(page, [plan(0.95, draw({ kind: "doodle", doodle: "water-cycle", title: "Water rising" })), plan(0.95, draw({ kind: "formula", tex: "E=mc^2", variables: [] }))]);
  await startListening(page);
  await say(page, "The water cycle.");
  await expect.poll(() => aiShapes(page)).toHaveLength(1);
  await say(page, "Energy equals m c squared.");
  await page.waitForTimeout(2000);
  await page.getByTestId("mic-toggle").click();
  await page.waitForTimeout(1500);
  await page.goto("/playback");
  await page.waitForTimeout(3000);
  expect([...new Set(seen)]).toEqual([]);
});

test("every page sends the security headers", async ({ request }) => {
  for (const p of ["/", "/sign-in", "/api/health"]) {
    const h = (await request.get(p)).headers();
    expect(h["content-security-policy"], p).toContain("frame-ancestors 'none'");
    expect(h["x-frame-options"], p).toBe("DENY");
    expect(h["x-content-type-options"], p).toBe("nosniff");
    expect(h["permissions-policy"], p).toBe("microphone=(self), camera=()");
  }
});
