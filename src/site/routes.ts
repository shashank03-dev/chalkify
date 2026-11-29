// Where old links go now that the landing page owns /. Pure, so the proxy and the tests share it.

/**
 * Board links from before setup moved (/?pack=…, /?clean, also a bare `clean` with no value) still open the board,
 * with their query kept. Anything else at / is the landing page: null.
 */
export function oldBoardTarget(search: string): string | null {
  const q = search.startsWith("?") ? search : `?${search}`;
  const params = new URLSearchParams(q);
  return params.has("pack") || params.has("clean") ? `/board${q}` : null;
}

/** Where the site's "Start free" and "Sign in" go, and where a person lands once signed in. */
export const SITE_ROUTES = { signIn: "/sign-in", start: "/start", account: "/account" } as const;

/** Pages only a signed-in person can open (the proxy sends anyone else to sign-in, then back). */
export const APP_PAGES = ["/start", "/board", "/playback", "/account"] as const;

/**
 * Where to go after signing in: the page they were sent away from, if it is one of ours. Anything that could leave
 * the site (another host, `//host`, `/\host`, a scheme) or loop back to sign-in or the API goes to /start instead.
 */
export function safeNext(raw: string | null | undefined): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return SITE_ROUTES.start;
  const url = new URL(raw, "http://chalkify.invalid");
  // The URL parser drops tabs and newlines, so "/\t/evil.example" reads as "//evil.example": caught here.
  if (url.origin !== "http://chalkify.invalid") return SITE_ROUTES.start;
  if (!APP_PAGES.some((p) => url.pathname === p || url.pathname.startsWith(`${p}/`))) return SITE_ROUTES.start;
  return url.pathname + url.search;
}

/** The sign-in page that comes back to `path` afterwards. */
export const signInFor = (path: string) => `${SITE_ROUTES.signIn}?next=${encodeURIComponent(path)}`;
