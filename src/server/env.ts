// What a production server must have before it takes a request. Checked once at startup (src/instrumentation.ts):
// a missing value stops the deploy with its name, instead of failing on a person's first click.
// Optional services (voice, models, search, errors) only switch features off; they are listed in README.

/** Every value production can't run without. Named in the error, never their values. */
export const REQUIRED = [
  "DATABASE_URL",
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "STORAGE_ENDPOINT",
  "STORAGE_BUCKET",
  "STORAGE_ACCESS_KEY_ID",
  "STORAGE_SECRET_ACCESS_KEY",
] as const;

/** The problems with an environment, empty when it can run. */
export function envProblems(env: Record<string, string | undefined>): string[] {
  const problems: string[] = REQUIRED.filter((k) => !env[k]?.trim()).map((k) => `${k} is not set`);
  const secret = env.BETTER_AUTH_SECRET?.trim();
  if (secret && secret.length < 32) problems.push("BETTER_AUTH_SECRET must be at least 32 characters");
  for (const k of ["BETTER_AUTH_URL", "STORAGE_ENDPOINT"] as const) {
    const v = env[k]?.trim();
    if (!v) continue;
    let url: URL | null = null;
    try { url = new URL(v); } catch { /* reported below */ }
    if (!url || !/^https?:$/.test(url.protocol)) problems.push(`${k} must be an http(s) URL`);
    else if (env.NODE_ENV === "production" && url.protocol !== "https:" && !/^(localhost|127\.0\.0\.1)$/.test(url.hostname)) problems.push(`${k} must use https`);
  }
  return problems;
}

/** Throws with every problem at once. */
export function assertEnv(env: Record<string, string | undefined>): void {
  const problems = envProblems(env);
  if (problems.length) throw new Error(`Chalkify can't start:\n- ${problems.join("\n- ")}`);
}

/** A positive whole number from the environment, else the default (bad values never loosen a limit to 0 or NaN). */
export function intFrom(v: string | undefined, fallback: number): number {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}
