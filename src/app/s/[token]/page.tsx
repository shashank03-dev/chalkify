// /s/<token>: a shared talk, public and read-only. Found only through its link: never indexed, never listed.
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { app } from "@/server/app";
import { sharedTalk } from "@/server/shares";
import { en } from "@/i18n/en";
import { Viewer } from "./Viewer";

type Props = { params: Promise<{ token: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const s = await sharedTalk(app().db, (await params).token);
  const title = s ? en.share.title(s.title || en.account.talkKinds.board) : en.share.gone;
  return { title: { absolute: title }, description: en.share.description, robots: { index: false, follow: false }, openGraph: { title, description: en.share.description } };
}

export default async function Shared({ params }: Props) {
  const token = (await params).token;
  const s = await sharedTalk(app().db, token);
  if (!s) notFound(); // a stopped or made-up link: a real 404 (./not-found.tsx says so plainly)
  return <Viewer token={token} title={s.title || en.account.talkKinds.board} talk={s.talk} />;
}
