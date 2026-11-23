"use client";
// /sandbox: practice board for the teacher. Local only: no sync room, no orchestrator, never broadcast.
import dynamic from "next/dynamic";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef } from "react";
import type { OrchestratorEvent } from "@contracts/types";
import { loadLocal } from "@/briefing/store";
import { useAuth } from "@/components/auth/useAuth";
import { SandboxPage } from "@/components/pages/SandboxPage";
import { DEMO_BUNDLES } from "@/modes/demo/scripts";
import { en } from "@/i18n/en";

const LiveClassroom = dynamic(() => import("./LiveClassroom").then((m) => m.LiveClassroom), { ssr: false });

export function SandboxClient() {
  const router = useRouter();
  const q = useSearchParams();
  const { user, ready } = useAuth();
  const listeners = useRef(new Set<(e: OrchestratorEvent) => void>());
  const subscribe = useCallback((fn: (e: OrchestratorEvent) => void) => {
    listeners.current.add(fn);
    return () => { listeners.current.delete(fn); };
  }, []);
  const onEvent = useCallback((e: OrchestratorEvent) => { for (const l of listeners.current) l(e); }, []);
  useEffect(() => {
    if (ready && (!user || user.role === "student")) router.replace("/login");
  }, [ready, user, router]);
  if (!ready || !user || user.role === "student") return <p className="p-6 text-muted">{en.common.loading}</p>;
  const lecture = q.get("lecture");
  const topicMap = (lecture && loadLocal(lecture)?.map) || DEMO_BUNDLES[0]!.topicMap;
  return (
    <div className="h-dvh">
      <SandboxPage
        subscribe={subscribe}
        onExit={() => (window.opener ? window.close() : router.push("/dashboard"))}
        renderBoard={() => (
          <LiveClassroom lectureId={`sandbox-${user.id}`} orgId={user.org_id} topicMap={topicMap} mode="sandbox" presenterId={user.id} presenterName={user.display_name} onEvent={onEvent} />
        )}
      />
    </div>
  );
}
