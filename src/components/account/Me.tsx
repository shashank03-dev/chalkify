"use client";
// Who is signed in, for the app's client pages (the server layout checked the session and passes this down).
// Before the page shows, this browser is claimed for them: if someone else used Chalkify here last, their talks and
// recordings are cleared first (src/account/local.ts), so a shared computer never shows one person's work to another.
import { createContext, useContext, useEffect, useState } from "react";
import { browserData, claim } from "@/account/local";
import { PageLoading } from "@/components/ui";
import { en } from "@/i18n/en";

export interface Me { id: string; name: string; email: string; image: string | null }

const Ctx = createContext<Me | null>(null);

export function MeProvider({ me, children }: { me: Me; children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    void claim(browserData(), me.id).catch(() => false).finally(() => { if (live) setReady(true); });
    return () => { live = false; };
  }, [me.id]);
  return <Ctx.Provider value={me}>{ready ? children : <PageLoading label={en.loading} />}</Ctx.Provider>;
}

/** The signed-in person; null only outside the app's pages (tests that mount a component alone). */
export const useMe = () => useContext(Ctx);
