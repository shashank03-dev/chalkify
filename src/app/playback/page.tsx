"use client";
import dynamic from "next/dynamic";
import { PageLoading } from "@/components/ui";
import { en } from "@/i18n/en";

// Playback reads the recording from this browser (IndexedDB): it never renders on the server.
const PlaybackPage = dynamic(() => import("@/components/playback/PlaybackPage").then((m) => m.PlaybackPage), { ssr: false, loading: () => <PageLoading label={en.playback.loading} /> });

export default function Playback() {
  return <PlaybackPage />;
}
