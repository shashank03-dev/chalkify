"use client";
import dynamic from "next/dynamic";
import { PageLoading } from "@/components/ui";
import { en } from "@/i18n/en";

// tldraw needs the browser; the board never renders on the server.
const BoardPage = dynamic(() => import("@/components/board/BoardWithAccount").then((m) => m.BoardWithAccount), { ssr: false, loading: () => <PageLoading label={en.board.loading} /> });

export default function Board() {
  return <BoardPage />;
}
