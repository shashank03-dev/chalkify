"use client";
import dynamic from "next/dynamic";
import { use } from "react";
import { en } from "@/i18n/en";

// The replay log is read from this browser, so the client renders it (no server markup to mismatch).
const ReplayClient = dynamic(() => import("@/components/student/ReplayClient").then((m) => m.ReplayClient), {
  ssr: false,
  loading: () => <p className="p-6 text-muted">{en.replay.loading}</p>,
});

export default function Replay({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <ReplayClient lectureId={id} />;
}
