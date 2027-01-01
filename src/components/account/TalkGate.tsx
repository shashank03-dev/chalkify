"use client";
// Opens a talk from the account before the board reads it, then keeps it saved there while the board is open.
// The account being slow or down never blocks the talk: after a short wait the board opens with what this browser has.
import { useEffect, useState } from "react";
import { hydrate, TalkMirror, type Stores } from "@/account/talkSync";
import { PageLoading } from "@/components/ui";
import { en } from "@/i18n/en";
import { useMe } from "./Me";

const WAIT_MS = 2500;

export function TalkGate({ talk, children }: { talk: string; children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const owner = useMe()?.id ?? "";
  useEffect(() => {
    const s: Stores = { session: window.sessionStorage, local: window.localStorage };
    let live = true;
    const open = () => { if (live) setReady(true); };
    const t = setTimeout(open, WAIT_MS);
    void hydrate(talk, s).catch(() => "kept").finally(() => { clearTimeout(t); open(); });
    const mirror = new TalkMirror(talk, s, owner);
    mirror.start();
    const leave = () => void mirror.tick(true);
    addEventListener("pagehide", leave);
    return () => { live = false; clearTimeout(t); mirror.stop(); removeEventListener("pagehide", leave); void mirror.tick(); };
  }, [talk, owner]);
  return ready ? children : <PageLoading label={en.board.loading} />;
}
