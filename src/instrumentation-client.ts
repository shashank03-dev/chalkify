// The browser's error reports (src/server/sentry.ts says what is and isn't sent). Off without NEXT_PUBLIC_SENTRY_DSN.
// Loaded only when on: a static import shipped Sentry's ~95 KB (gzipped) to every visitor even with reports off.
import { sentryOptions } from "./server/sentry";

const options = sentryOptions(process.env.NEXT_PUBLIC_SENTRY_DSN);
if (options) void import("@sentry/nextjs").then((Sentry) => Sentry.init(options as Parameters<typeof Sentry.init>[0]));
