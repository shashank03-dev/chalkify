"use client";
// The board as the app opens it: its talk and that talk's own board document taken from the account first (when the account's
// copy is newer than this browser's), then kept saved there while the board is open. The account being slow or down
// never blocks the board for long.
import { useEffect, useState } from "react";
import { incoming } from "@/account/boardSync";
import { TalkGate } from "@/components/account/TalkGate";
import { useMe } from "@/components/account/Me";
import { PageLoading } from "@/components/ui";
import { en } from "@/i18n/en";
import { talkOf } from "@/playback/media";
import { BoardPage } from "./BoardPage";

const WAIT_MS = 4000;

export function BoardWithAccount() {
  const me = useMe();
  const [talk] = useState(() => talkOf(window.location.search, window.sessionStorage));
  const [doc, setDoc] = useState<{ ready: boolean; got?: { document: unknown; version: number } }>({ ready: !me });
  useEffect(() => {
    if (!me) return;
    let live = true;
    const done = (got?: { document: unknown; version: number }) => { if (live) setDoc((d) => (d.ready ? d : { ready: true, got })); };
    const t = setTimeout(() => done(), WAIT_MS);
    void incoming(me.id, talk, window.localStorage).then((r) => done(r ?? undefined), () => done()).finally(() => clearTimeout(t));
    return () => { live = false; clearTimeout(t); };
  }, [me, talk]);
  if (!doc.ready) return <PageLoading label={en.board.loading} />;
  return <TalkGate talk={talk}><BoardPage initialDoc={doc.got} /></TalkGate>;
}
