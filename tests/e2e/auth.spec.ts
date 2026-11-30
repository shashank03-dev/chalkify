// Sign-in and the account: the app is closed to anyone signed out (pages go to sign-in and come back, the API says
// 401), a forged cookie gets nowhere, Google sign-in leaves for Google with the right way back, a signed-in person
// skips sign-in, the account page saves what they use it for, shows today's use, downloads their data, signs out
// and deletes the account; a used-up daily limit tells the board. Needs pnpm db:up.
import { expect, test, type BrowserContext } from "./fixtures";
import { E2E_USER, person, sql } from "./auth.setup";

const signedOut = { storageState: { cookies: [], origins: [] } };

async function axe(page: import("@playwright/test").Page) {
  const { default: AxeBuilder } = await import("@axe-core/playwright");
  return (await new AxeBuilder({ page }).analyze()).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
}

/** A throwaway person for tests that sign out or delete (the shared test person must stay signed in). */
async function own(context: BrowserContext, tag: string) {
  const p = await person({ email: `e2e-${tag}-${Date.now()}@chalkify.test`, name: `Temp ${tag}` });
  await context.clearCookies();
  await context.addCookies(p.cookies);
  return p;
}

test.describe("signed out", () => {
  test.use(signedOut);

  test("every app page goes to sign-in and remembers the exact page", async ({ page }) => {
    for (const path of ["/start", "/board?s=t1&clean", "/playback", "/account"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/sign-in\?next=/);
      // Next writes a bare ?clean as ?clean= on the way through; the board only asks whether it is there.
      const back = new URL(page.url()).searchParams.get("next")!;
      expect(new URL(back, "http://x").pathname + "?" + new URL(back, "http://x").searchParams).toBe(new URL(path, "http://x").pathname + "?" + new URL(path, "http://x").searchParams);
    }
    await expect(page.getByRole("heading", { level: 1, name: "Sign in to Chalkify" })).toBeVisible();
  });

  test("every API route answers 401 and does no work; sign-in itself and the health check stay open", async ({ request }) => {
    for (const [method, path] of [["POST", "/api/board/decide"], ["POST", "/api/asr/token"], ["POST", "/api/board/research"], ["GET", "/api/demo/pack?name=chalkify"],
      ["POST", "/api/demo/pack/check"], ["POST", "/api/setup/understand"], ["POST", "/api/setup/revise"], ["GET", "/api/me"], ["POST", "/api/me/kind"], ["GET", "/api/me/export"]] as const) {
      const r = await request.fetch(path, { method, data: method === "POST" ? {} : undefined });
      expect(r.status(), path).toBe(401);
      expect(await r.json(), path).toEqual({ error: "signed_out" });
    }
    expect((await request.get("/api/auth/get-session")).status()).toBe(200);
    const health = await request.get("/api/health");
    // Which optional services show depends on the keys this machine has; up and reaching the database is what counts.
    expect(health.status()).toBe(200);
    expect(await health.json()).toMatchObject({ ok: true, db: true });
  });

  test("a forged session cookie gets past the proxy's quick look but not the real check", async ({ page, context }) => {
    await context.addCookies([{ name: "better-auth.session_token", value: "forged.c2lnbmF0dXJl", domain: "localhost", path: "/" }]);
    await page.goto("/board?s=t9");
    await expect(page).toHaveURL(`/sign-in?next=${encodeURIComponent("/board?s=t9")}`);
    const r = await page.request.post("/api/board/decide", { data: {} });
    expect([r.status(), await r.json()]).toEqual([401, { error: "signed_out" }]);
  });

  test("Continue with Google asks Better Auth to go to Google, coming back to the page they wanted", async ({ page }) => {
    let sent: { provider?: string; callbackURL?: string; errorCallbackURL?: string } = {};
    await page.route("**/api/auth/sign-in/social", (r) => {
      sent = r.request().postDataJSON();
      return r.fulfill({ json: { url: "/sign-in?pretend=google", redirect: true } });
    });
    await page.goto("/sign-in?next=%2Fboard%3Fs%3Dt1");
    await page.getByTestId("google-sign-in").click();
    await expect(page).toHaveURL(/pretend=google/);
    expect(sent).toEqual({ provider: "google", callbackURL: "/board?s=t1", errorCallbackURL: "/sign-in?next=%2Fboard%3Fs%3Dt1" });
  });

  test("a sign-in that came back from Google with an error says so; an unsafe next goes to /start", async ({ page }) => {
    let sent: { callbackURL?: string } = {};
    await page.route("**/api/auth/sign-in/social", (r) => { sent = r.request().postDataJSON(); return r.fulfill({ status: 404, json: { code: "PROVIDER_NOT_FOUND" } }); });
    await page.goto("/sign-in?next=https%3A%2F%2Fevil.example&error=access_denied");
    await expect(page.getByRole("status")).toHaveText("Google sign-in didn't finish. Try again.");
    await page.getByTestId("google-sign-in").click();
    await expect(page.getByRole("status")).toHaveText("Sign-in isn't switched on yet.");
    expect(sent.callbackURL).toBe("/start");
  });
});

test.describe("signed in", () => {
  test("sign-in goes straight on: to the page asked for, else to setup", async ({ page }) => {
    await page.goto("/sign-in?next=%2Faccount");
    await expect(page).toHaveURL("/account");
    await page.goto("/sign-in");
    await expect(page).toHaveURL("/start");
  });

  test("the account shows who they are and today's use; what they use it for (any mix) is saved and stays after a reload", async ({ page, context }) => {
    await own(context, "kind");
    await page.goto("/account");
    await expect(page.getByText(/^Temp kind$/)).toBeVisible();
    await expect(page.getByRole("button", { pressed: true })).toHaveCount(0);
    // Any mix: two picked, both kept after a reload.
    await page.getByRole("button", { name: "Showcases" }).click();
    await expect(page.getByRole("status")).toHaveText("Saved");
    const second = page.waitForResponse((r) => r.url().endsWith("/api/me/kind") && r.request().postData()!.includes("teacher"));
    await page.getByRole("button", { name: "Teaching" }).click();
    await second;
    await page.reload();
    await expect(page.getByRole("button", { name: "Showcases" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Teaching" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Talks and meetings", exact: true })).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByText("Drawings asked")).toBeVisible();
    await expect(page.getByText(/^0 of 3000$/)).toBeVisible();
    expect(await axe(page)).toEqual([]);
  });

  test("download my data is a JSON file of their own account, with no sign-in secrets", async ({ page, context }) => {
    const p = await own(context, "export");
    await page.goto("/account");
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download my data" }).click()]);
    expect(file.suggestedFilename()).toMatch(/^chalkify-\d{4}-\d{2}-\d{2}\.json$/);
    const text = await (await import("node:fs/promises")).readFile((await file.path())!, "utf8");
    const body = JSON.parse(text);
    expect(body.user).toMatchObject({ id: p.id, name: "Temp export" });
    expect(text).not.toContain(p.cookies[0]!.value.split(".")[0]!);
  });

  test("sign out ends the session: the app sends them to sign-in again", async ({ page, context }) => {
    await own(context, "out");
    await page.goto("/account");
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL("/");
    await page.goto("/start");
    await expect(page).toHaveURL(/\/sign-in\?next=%2Fstart$/);
  });

  test("delete account asks first, then removes the person and everything they own", async ({ page, context }) => {
    const p = await own(context, "del");
    await sql((q) => q`insert into talk (user_id, id, title, kind, data) values (${p.id}, 't1', 'Water', 'lesson', '{}')`);
    await page.goto("/account");
    await page.getByRole("button", { name: "Delete account" }).click();
    await expect(page.getByRole("alertdialog")).toContainText("This can't be undone.");
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await page.getByRole("button", { name: "Delete account" }).click();
    await page.getByRole("button", { name: "Delete for good" }).click();
    await expect(page).toHaveURL("/");
    expect(await sql((q) => q`select count(*)::int as n from "user" where id = ${p.id}`)).toEqual([{ n: 0 }]);
    expect(await sql((q) => q`select count(*)::int as n from talk where user_id = ${p.id}`)).toEqual([{ n: 0 }]);
  });

  test("an old session must sign in again before deleting; nothing is deleted", async ({ page, context }) => {
    const p = await own(context, "stale");
    await sql((q) => q`update session set created_at = now() - interval '2 days' where user_id = ${p.id}`);
    await page.goto("/account");
    await page.getByRole("button", { name: "Delete account" }).click();
    await page.getByRole("button", { name: "Delete for good" }).click();
    await expect(page.getByRole("alertdialog")).toContainText("For safety, sign in again, then delete.");
    await expect(page.getByRole("button", { name: "Sign in again" })).toBeVisible();
    expect(await sql((q) => q`select count(*)::int as n from "user" where id = ${p.id}`)).toEqual([{ n: 1 }]);
  });

  test("a used-up daily limit is refused before any AI call, naming what ran out", async ({ page, context }) => {
    const p = await own(context, "limit");
    await sql((q) => q`insert into usage (user_id, day, what, n) values (${p.id}, ${new Date().toISOString().slice(0, 10)}, 'decide', 3000)`);
    const r = await page.request.post("/api/board/decide", { data: { recent: "", fresh: "hello", board: [] } });
    expect([r.status(), await r.json()]).toEqual([429, { error: "daily_limit", what: "decide" }]);
  });

  test("each test is signed in as its own fresh test person", async ({ request }) => {
    const me = await (await request.get("/api/me")).json();
    expect(me.user).toMatchObject({ name: E2E_USER.name, email: expect.stringMatching(/^e2e-.*@chalkify\.test$/) });
  });
});
