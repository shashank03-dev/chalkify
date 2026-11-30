// Next 16 proxy (was middleware). Two jobs, both cheap (no database here, as Better Auth advises):
// 1. Old board links at / (from when setup lived there) go to the board.
// 2. The app's pages and API need a session cookie: without one, pages go to sign-in (and back after), the API
//    answers 401. A cookie here is only a hint; every page and route checks the real session itself.
import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { oldBoardTarget, signInFor } from "@/site/routes";

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (pathname === "/") {
    const to = oldBoardTarget(search);
    return to ? NextResponse.redirect(new URL(to, request.url), 307) : NextResponse.next();
  }
  if (getSessionCookie(request)) {
    // The page checks the real session; if that fails it sends them to sign-in and back here.
    const h = new Headers(request.headers);
    h.set("x-chalkify-path", pathname + search);
    return NextResponse.next({ request: { headers: h } });
  }
  if (pathname.startsWith("/api/")) return NextResponse.json({ error: "signed_out" }, { status: 401, headers: { "cache-control": "no-store" } });
  return NextResponse.redirect(new URL(signInFor(pathname + search), request.url), 307);
}

// The app's pages, and every API route except sign-in itself, the health check and what share links show (/api/s/,
// read through the link's token; the /s/ pages themselves are never matched).
export const config = { matcher: ["/", "/start/:path*", "/board/:path*", "/playback/:path*", "/account/:path*", "/api/((?!auth/|health$|s/).*)"] };
