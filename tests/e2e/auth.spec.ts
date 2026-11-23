import { expect, test } from "@playwright/test";

// Runs against `next dev` with AUTH_DEV_SEED=1 (see playwright.config.ts): an in-memory seeded school.
test("teacher signs in with email and password and lands on the dashboard", async ({ page, context }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("teacher@demo.test");
  await page.getByLabel("Password").fill("demo-teacher-pass");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByTestId("signed-in-as")).toContainText("Demo Teacher");
  const cookies = await context.cookies();
  const rt = cookies.find((c) => c.name === "__Host-chalk_rt");
  expect(rt?.httpOnly).toBe(true);
  expect(rt?.sameSite).toBe("Strict");
  // The access token is never persisted in web storage.
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + JSON.stringify({ ...sessionStorage }));
  expect(stored).not.toMatch(/eyJ[\w-]+\.eyJ/);
  // Reload: the session comes back from the refresh cookie.
  await page.reload();
  await expect(page.getByTestId("signed-in-as")).toContainText("Demo Teacher");
});

test("wrong password shows an error and stays on login", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("Email").fill("teacher@demo.test");
  await page.getByLabel("Password").fill("wrong-password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

test("student signs in with join code, name and PIN (no email)", async ({ page }) => {
  await page.goto("/login");
  await page.getByRole("tab", { name: "Student" }).click();
  await page.getByLabel("Class join code").fill("demo9a");
  await page.getByLabel("Your name").fill("Asha");
  await page.getByLabel("6-digit PIN").fill("246810");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByTestId("signed-in-as")).toContainText("Asha");
  await expect(page.getByTestId("new-briefing")).toHaveCount(0); // students cannot create lectures
});
