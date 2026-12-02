import { afterEach, describe, expect, it, vi } from "vitest";
import { BRAND } from "@/config/brand";
import { scrub, sentryConnect, sentryOptions } from "@/server/sentry";
import { PRIVACY, TERMS } from "@/site/legal";

describe("error reports", () => {
  it("are off without a DSN; on, they send no personal data, no breadcrumbs and no tracing", () => {
    expect(sentryOptions(undefined)).toBeNull();
    expect(sentryOptions("")).toBeNull();
    const o = sentryOptions("https://k@o1.ingest.us.sentry.io/2", "production")!;
    expect(o).toMatchObject({ dsn: "https://k@o1.ingest.us.sentry.io/2", environment: "production", sendDefaultPii: false, tracesSampleRate: 0, maxBreadcrumbs: 0 });
    expect(sentryOptions("https://k@x.io/1")!.environment).toBe(process.env.NODE_ENV);
  });

  it("a report keeps the URL and method of a request, and drops cookies, headers, body, user and breadcrumbs", () => {
    const out = scrub({ message: "x", request: { url: "/api/board/decide", method: "POST", cookies: { s: "t" }, headers: { cookie: "s=t" }, data: "the talk" }, user: { email: "a@x.io", ip_address: "1.2.3.4" }, breadcrumbs: [{ message: "typed words" }] });
    expect(out).toEqual({ message: "x", request: { url: "/api/board/decide", method: "POST" } });
    expect(scrub({ message: "no request" })).toEqual({ message: "no request" });
  });

  it("the policy lets the browser reach only Sentry's own ingest host, over https", () => {
    expect(sentryConnect("https://k@o1.ingest.us.sentry.io/2")).toBe(" https://o1.ingest.us.sentry.io");
    for (const bad of [undefined, "", "not a url", "http://k@insecure.example/1"]) expect(sentryConnect(bad)).toBe("");
  });
});

describe("server start", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

  it("in production, refuses to start without what it needs, naming it", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    const { register } = await import("@/instrumentation");
    await expect(register()).rejects.toThrow("DATABASE_URL is not set");
  });

  it("in dev, and in the edge runtime, starts anyway; request errors go nowhere without a DSN", async () => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    const m = await import("@/instrumentation");
    await expect(m.register()).resolves.toBeUndefined();
    vi.stubEnv("NEXT_RUNTIME", "edge");
    await expect(m.register()).resolves.toBeUndefined();
    await expect(m.onRequestError(new Error("x"), { path: "/", method: "GET", headers: {} }, { routerKind: "App Router", routePath: "/", routeType: "render", renderSource: "react-server-components", revalidateReason: undefined })).resolves.toBeUndefined();
  });

  it("with a DSN, the server starts Sentry and hands it request errors", async () => {
    const init = vi.fn(), captureRequestError = vi.fn();
    vi.doMock("@sentry/nextjs", () => ({ init, captureRequestError }));
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://k@o1.ingest.sentry.io/2");
    const m = await import("@/instrumentation");
    await m.register();
    expect(init).toHaveBeenCalledWith(expect.objectContaining({ dsn: "https://k@o1.ingest.sentry.io/2", sendDefaultPii: false }));
    const ctx = { routerKind: "App Router", routePath: "/", routeType: "render", renderSource: "react-server-components", revalidateReason: undefined } as const;
    await m.onRequestError(new Error("boom"), { path: "/", method: "GET", headers: {} }, ctx);
    expect(captureRequestError).toHaveBeenCalledTimes(1);
    vi.doUnmock("@sentry/nextjs");
  });
});

describe("privacy and terms", () => {
  it("name every service that sees data, how to delete and download, and who to write to", () => {
    const text = JSON.stringify(PRIVACY);
    for (const word of ["Google", "Deepgram", "AI model provider", "Tavily", "Vercel", "Vercel Web Analytics", "Neon", "Cloudflare", "Sentry", "delete your account", "Download a copy", BRAND.contact]) expect(text, word).toContain(word);
    expect(JSON.stringify(TERMS)).toContain(BRAND.contact);
    for (const d of [PRIVACY, TERMS]) {
      expect(d.updated).toMatch(/^\d{1,2} \w+ \d{4}$/);
      expect(d.sections.every((s) => s.heading && s.body.length)).toBe(true);
    }
  });
});
