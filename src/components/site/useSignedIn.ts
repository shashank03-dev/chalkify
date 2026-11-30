"use client";
// Who is signed in, for the public pages (which stay static: no session lookup on the server). Asked once in the
// browser from Better Auth's own session endpoint (200 with null when signed out, so no error in the console):
// undefined while asking, null when signed out (or the answer didn't come), else their name and picture.
import { useEffect, useState } from "react";

export interface SignedInPerson { name: string; image: string | null }

const browserFetch: typeof fetch = (u, i) => fetch(u, i);

export function useSignedIn(f: typeof fetch = browserFetch): SignedInPerson | null | undefined {
  const [who, setWho] = useState<SignedInPerson | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    f("/api/auth/get-session", { cache: "no-store", credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: { user?: { name?: unknown; image?: unknown } } | null) => {
        const u = b?.user;
        if (live) setWho(u && typeof u.name === "string" ? { name: u.name, image: typeof u.image === "string" ? u.image : null } : null);
      }, () => { if (live) setWho(null); });
    return () => { live = false; };
  }, [f]);
  return who;
}
