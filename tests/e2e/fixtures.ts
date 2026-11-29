// Every e2e test signs in as its own fresh test person, so nothing one test keeps in its account (a board, a talk,
// a recording) reaches another: like a fresh browser was before accounts. Specs import `test` from here; a spec
// that must be signed out sets `test.use({ storageState: { cookies: [], origins: [] } })` as before.
import { test as base } from "@playwright/test";
import { E2E_USER, person } from "./auth.setup";

export const test = base.extend({
  storageState: async ({}, provide, info) => {
    const p = await person({ email: `e2e-${info.testId}-${info.repeatEachIndex}-${info.retry}@chalkify.test`, name: E2E_USER.name });
    await provide({ cookies: p.cookies, origins: [] });
  },
});

export { expect } from "@playwright/test";
export type { Browser, BrowserContext, Page } from "@playwright/test";
