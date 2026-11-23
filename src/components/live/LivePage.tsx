"use client";
// /live/[id]: teacher only. Mic check + voice enrollment, then the live board.
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { loadLocal } from "@/briefing/store";
import { useAuth } from "@/components/auth/useAuth";
import { authClient } from "@/auth/client";
import { en } from "@/i18n/en";
import { MicCheck } from "./MicCheck";

const LiveClassroom = dynamic(() => import("./LiveClassroom").then((m) => m.LiveClassroom), { ssr: false });

const ORCH = process.env.NEXT_PUBLIC_ORCHESTRATOR_URL;
const SYNC = process.env.NEXT_PUBLIC_SYNC_URL;

export function LivePage({ lectureId }: { lectureId: string }) {
  const router = useRouter();
  const { user, ready, needsReauth } = useAuth();
  const [checked, setChecked] = useState(false);
  // Stable callbacks that read the current token at connect time (sockets outlive token expiry, spec 5).
  const token = () => encodeURIComponent(authClient().get().accessToken ?? "");
  const syncUri = useCallback(() => `${SYNC}/room/${encodeURIComponent(lectureId)}?token=${token()}`, [lectureId]);
  const orchestratorUrl = useCallback((id: string) => `${ORCH}/lecture/${encodeURIComponent(id)}?token=${token()}`, []);
  const briefing = typeof window === "undefined" ? null : loadLocal(lectureId);

  useEffect(() => {
    if (ready && (!user || user.role === "student")) router.replace("/login");
  }, [ready, user, router]);

  if (!ready || !user || user.role === "student") return <p className="p-6 text-muted">{en.common.loading}</p>;
  if (!briefing) {
    // TODO(Chalkify): load the topic map from Supabase when this browser has no local copy [src/components/live/LivePage.tsx]
    return <p className="p-6">{en.common.notFound} <a className="text-primary" href={`/briefing/${lectureId}`}>{en.briefing.title}</a></p>;
  }
  if (!checked) return <MicCheck onDone={() => setChecked(true)} />;

  return (
    <LiveClassroom
      lectureId={lectureId}
      orgId={user.org_id}
      topicMap={briefing.map}
      mode="live"
      presenterId={user.id}
      presenterName={user.display_name}
      reauthNeeded={needsReauth && authClient().shouldPromptReauth("paused")}
      orchestratorUrl={ORCH ? orchestratorUrl : undefined}
      syncUri={SYNC ? syncUri : null}
    />
  );
}
