// The real sign-in check for the app's pages (the proxy only saw a cookie). Expired, revoked or forged: back to
// sign-in, then back to the exact page (the proxy passes it on in x-chalkify-path).
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { userOf, type SignedIn } from "@/server/auth";
import { app } from "@/server/app";
import { safeNext, signInFor } from "@/site/routes";

export async function requireUser(page: string): Promise<SignedIn> {
  const h = await headers();
  const who = await userOf(app().auth, h);
  if (!who) redirect(signInFor(safeNext(h.get("x-chalkify-path") ?? page)));
  return who;
}
