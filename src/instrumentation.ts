// Runs once when a server starts. In production it refuses to start without what sign-in, the database and file
// storage need (src/server/env.ts), naming each missing value, so a bad deploy fails at once instead of on a click.
// With NEXT_PUBLIC_SENTRY_DSN set, server errors are reported (src/server/sentry.ts says what is sent).
import type { Instrumentation } from "next";

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const options = (await import("./server/sentry")).sentryOptions(process.env.NEXT_PUBLIC_SENTRY_DSN);
  if (options) (await import("@sentry/nextjs")).init(options as Parameters<typeof import("@sentry/nextjs").init>[0]);
  if (process.env.NODE_ENV !== "production") return;
  const { assertEnv } = await import("./server/env");
  assertEnv(process.env);
}

export const onRequestError: Instrumentation.onRequestError = async (...args) => {
  if (!process.env.NEXT_PUBLIC_SENTRY_DSN) return;
  (await import("@sentry/nextjs")).captureRequestError(...args);
};
