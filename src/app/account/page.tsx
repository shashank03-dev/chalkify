// /account: signed-in only (checked here, not only in the proxy).
import type { Metadata, Viewport } from "next";
import { AccountPage } from "@/components/account/AccountPage";
import { app } from "@/server/app";
import { kindsOf } from "@/server/me";
import { listTalks } from "@/server/talks";
import { listRecordings } from "@/server/recordings";
import { storageLimit, storageUsed } from "@/server/doc";
import { requireUser } from "../requireUser";

export const metadata: Metadata = { title: "Account" };
export const viewport: Viewport = { themeColor: "#fafaf9", colorScheme: "light" };

export default async function Account() {
  const who = await requireUser("/account");
  const db = app().db;
  const [kinds, usage, list, recs, used] = await Promise.all([
    kindsOf(db, who.id), app().quota.today(who.id), listTalks(who, { db }).then((r) => r.json()), listRecordings(who, { db }).then((r) => r.json()), storageUsed(db, who.id),
  ]);
  return <AccountPage user={{ ...who, kinds }} usage={usage} talks={list.talks} recordings={recs.recordings} storage={{ used, limit: storageLimit(process.env) }} />;
}
