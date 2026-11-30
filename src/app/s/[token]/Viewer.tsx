"use client";
import dynamic from "next/dynamic";

// The board and Playback run only in the browser (tldraw, audio).
export const Viewer = dynamic(() => import("@/components/share/ShareView").then((m) => m.ShareView), { ssr: false });
