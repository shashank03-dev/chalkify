// Error reports (Sentry), on only when NEXT_PUBLIC_SENTRY_DSN is set. Errors only: no session replay (it would record
// the board, and so a class's content), no performance tracing (the free plan's events go further), and nothing
// personal: no cookies, headers, IP or request bodies, as the Privacy page says.

/** A report with everything personal taken out. Typed loosely: the same function serves browser and server. */
export function scrub<E extends object>(event: E): E {
  const out = { ...event } as E & { request?: { url?: unknown; method?: unknown }; user?: unknown; breadcrumbs?: unknown };
  if (out.request) out.request = { url: out.request.url, method: out.request.method };
  delete out.user;
  // Breadcrumbs can hold what was typed or fetched (a talk's words): left out.
  delete out.breadcrumbs;
  return out;
}

/** Sentry's init options for a DSN, or null when error reports are off. */
export function sentryOptions(dsn: string | undefined, env = process.env.NODE_ENV) {
  if (!dsn) return null;
  return { dsn, environment: env, sendDefaultPii: false, tracesSampleRate: 0, maxBreadcrumbs: 0, beforeSend: scrub };
}

/** The CSP connect-src entry Sentry needs (its ingest host), from the DSN; empty when it is off or malformed. */
export function sentryConnect(dsn: string | undefined): string {
  if (!dsn) return "";
  try {
    const u = new URL(dsn);
    return u.protocol === "https:" ? ` https://${u.host}` : "";
  } catch {
    return "";
  }
}
