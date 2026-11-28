"use client";
import dynamic from "next/dynamic";

// tldraw needs the browser; the board never renders on the server.
const BoardPage = dynamic(() => import("@/components/board/BoardPage").then((m) => m.BoardPage), { ssr: false });

export default function Board() {
  return <BoardPage />;
}
