"use client";
import dynamic from "next/dynamic";
import { PageLoading } from "@/components/ui";
import { en } from "@/i18n/en";

// The board and Playback run only in the browser (tldraw, audio).
export const Viewer = dynamic(() => import("@/components/share/ShareView").then((m) => m.ShareView), { ssr: false, loading: () => <PageLoading label={en.share.boardLoading} /> });
