// The browser's error reports (src/server/sentry.ts says what is and isn't sent). Off without NEXT_PUBLIC_SENTRY_DSN.
import * as Sentry from "@sentry/nextjs";
import { sentryOptions } from "./server/sentry";

const options = sentryOptions(process.env.NEXT_PUBLIC_SENTRY_DSN);
if (options) Sentry.init(options as Parameters<typeof Sentry.init>[0]);
