import { expect, test, type Page } from "@playwright/test";
import { enG } from "../../src/i18n/en-g";

async function signInTeacher(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill("teacher@demo.test");
  await page.getByLabel("Password").fill("demo-teacher-pass");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

test("/sandbox opens a board for a signed-in teacher", async ({ page }) => {
  const errors = trackErrors(page);
  await signInTeacher(page);
  await page.goto("/sandbox");
  await expect(page.locator(".tl-canvas")).toBeVisible({ timeout: 30_000 });
  expect(errors).toEqual([]);
});

test("/replay/[id] shows the empty state when this browser has no saved log", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/replay/no-such-lecture");
  await expect(page.getByRole("status")).toHaveText(enG.replay.empty, { timeout: 30_000 });
  expect(errors).toEqual([]);
});

test("/watch/[id] asks a signed-out visitor to log in", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/watch/lec1");
  await expect(page.getByRole("link", { name: /log in|sign in/i })).toBeVisible({ timeout: 30_000 });
  expect(errors).toEqual([]);
});
