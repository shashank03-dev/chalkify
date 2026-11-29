// Better Auth's endpoints: Google sign-in and its callback, the session, sign out, delete account.
import { toNextJsHandler } from "better-auth/next-js";
import { app } from "@/server/app";

export const runtime = "nodejs";

export const GET = (req: Request) => toNextJsHandler(app().auth).GET(req);
export const POST = (req: Request) => toNextJsHandler(app().auth).POST(req);
