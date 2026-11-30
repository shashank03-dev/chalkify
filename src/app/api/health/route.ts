import { app } from "@/server/app";
import type { Env } from "@/server/handlers";
import { healthHandler } from "@/server/health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = () => healthHandler({ db: app().db, env: process.env as Env });
