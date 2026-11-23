"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { authClient } from "@/auth/client";
import { listLocal, type SavedBriefing } from "@/briefing/store";
import { Logo } from "@/components/brand/Logo";
import { useAuth } from "@/components/auth/useAuth";
import { en } from "@/i18n/en";

export default function Dashboard() {
  const router = useRouter();
  const { user, ready } = useAuth();
  const [briefings, setBriefings] = useState<SavedBriefing[]>([]);
  const [joinId, setJoinId] = useState("");

  useEffect(() => {
    // TODO(Chalkify): list lectures from Supabase (lectures + topic_maps) instead of this browser's saved briefings [src/app/dashboard/page.tsx]
    queueMicrotask(() => setBriefings(listLocal()));
  }, []);

  useEffect(() => {
    if (ready && !user) router.replace("/login");
  }, [ready, user, router]);

  if (!ready || !user) return <p className="p-6 text-muted">{en.dashboard.loading}</p>;

  return (
    <div className="mx-auto max-w-4xl px-4 py-6 sm:px-6">
      <header className="mb-8 flex items-center justify-between">
        <Logo size={22} />
        <div className="flex items-center gap-3 text-sm">
          <span className="text-muted" data-testid="signed-in-as">{en.dashboard.signedInAs(user.display_name)}</span>
          <button type="button" className="text-primary" onClick={() => void authClient().logout().then(() => router.replace("/login"))}>{en.nav.logout}</button>
        </div>
      </header>
      <main id="main">
        {user.role === "student" ? (
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const id = joinId.trim().split("/").pop(); if (id) router.push(`/watch/${encodeURIComponent(id)}`); }}>
            <input aria-label={en.dashboard.watchLink} value={joinId} onChange={(e) => setJoinId(e.target.value)} placeholder={en.dashboard.watchLink} className="flex-1 rounded-lg border border-border bg-surface px-3 py-2" />
            <button className="rounded-lg bg-primary px-4 py-2 text-white">{en.watch.title}</button>
          </form>
        ) : (
          <>
            <div className="mb-6 flex items-center justify-between">
              <h1 className="text-2xl font-semibold">{en.dashboard.title}</h1>
              <button type="button" data-testid="new-briefing" onClick={() => router.push(`/briefing/${crypto.randomUUID()}`)} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-white">
                {en.dashboard.newBriefing}
              </button>
            </div>
            {briefings.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-border p-8 text-center text-muted">{en.dashboard.empty}</p>
            ) : (
              <ul className="space-y-3">
                {briefings.map((b) => (
                  <li key={b.map.lecture_id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-4">
                    <div>
                      <p className="font-medium">{b.topic}</p>
                      <p className="text-xs text-muted">{en.briefing.nodeCount(b.map.nodes.length)} · {b.map.subject} · {b.map.grade}</p>
                    </div>
                    <div className="flex gap-2 text-sm">
                      <Link href={`/watch/${b.map.lecture_id}`} className="rounded-lg border border-border px-3 py-1.5">{en.dashboard.watchLink}</Link>
                      <Link href={`/live/${b.map.lecture_id}`} className="rounded-lg bg-primary px-3 py-1.5 text-white">{en.dashboard.goLive}</Link>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </main>
    </div>
  );
}
