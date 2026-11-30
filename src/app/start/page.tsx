// /start: the signed-in home. Their talks and recordings (and the storage they use) first (a Despo-style dashboard), and a new talk starts from
// here (/start/new), not on arrival. Old board links (/start?pack=, ?clean) still go straight to the board.
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Dashboard } from "@/components/start/Dashboard";
import { app } from "@/server/app";
import { listRecordings } from "@/server/recordings";
import { listTalks } from "@/server/talks";
import { storageLimit, storageUsed } from "@/server/doc";
import { en } from "@/i18n/en";
import { requireUser } from "../requireUser";

export const metadata: Metadata = { title: en.home.title };

type Query = Record<string, string | string[] | undefined>;
const OLD_BOARD = ["pack", "clean"];

export default async function Home({ searchParams }: { searchParams: Promise<Query> }) {
  const q = await searchParams;
  if (OLD_BOARD.some((k) => k in q)) {
    const qs = new URLSearchParams(Object.entries(q).flatMap(([k, v]) => (Array.isArray(v) ? v.map((x) => [k, x]) : [[k, v ?? ""]])));
    redirect(`/board?${qs.toString().replace(/=(?=&|$)/g, "")}`);
  }
  const who = await requireUser("/start");
  const db = app().db;
  const [talks, recs, used] = await Promise.all([listTalks(who, { db }).then((r) => r.json()), listRecordings(who, { db }).then((r) => r.json()), storageUsed(db, who.id)]);
  return <Dashboard user={{ name: who.name, email: who.email, image: who.image ?? null }} talks={talks.talks} recordings={recs.recordings} storage={{ used, limit: storageLimit(process.env) }} />;
}
