// Sign-in with Google: the one function the site calls. Better Auth sends the browser to Google and, once the
// person says yes, back to `next` (a page of ours, checked by safeNext). A failed round trip comes back to
// /sign-in with ?error=, which the page shows.
import { safeNext, SITE_ROUTES } from "@/site/routes";
import { authClient } from "./client";

export type SignInResult = { ok: true } | { ok: false; reason: "not_ready" | "failed" };

/** The slice of the auth client this uses, so tests can stand in for it. */
export interface SocialSignIn {
  signIn: { social(o: { provider: "google"; callbackURL: string; errorCallbackURL: string }): Promise<{ error: { status?: number; code?: string } | null }> };
}

/** Starts Google sign-in. ok: the browser is on its way to Google. not_ready: Google isn't set up on this server. */
export async function signInWithGoogle(next?: string | null, client: SocialSignIn = authClient as unknown as SocialSignIn): Promise<SignInResult> {
  const to = safeNext(next);
  const r = await client.signIn.social({ provider: "google", callbackURL: to, errorCallbackURL: `${SITE_ROUTES.signIn}?next=${encodeURIComponent(to)}` });
  if (!r.error) return { ok: true };
  const notSetUp = r.error.status === 404 || r.error.code === "PROVIDER_NOT_FOUND";
  return { ok: false, reason: notSetUp ? "not_ready" : "failed" };
}
