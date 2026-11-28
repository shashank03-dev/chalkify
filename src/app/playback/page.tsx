"use client";
import dynamic from "next/dynamic";

// Playback reads the recording from this browser (IndexedDB): it never renders on the server.
const PlaybackPage = dynamic(() => import("@/components/playback/PlaybackPage").then((m) => m.PlaybackPage), { ssr: false });

export default function Playback() {
  return <PlaybackPage />;
}
