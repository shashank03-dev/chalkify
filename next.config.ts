import type { NextConfig } from "next";
import { fileURLToPath } from "node:url";
import { sentryConnect } from "./src/server/sentry";

const ROOT = fileURLToPath(new URL(".", import.meta.url));
const dev = process.env.NODE_ENV !== "production";

/**
 * What a page may load. tldraw takes its fonts, icons and translations from cdn.tldraw.com; the mic streams to
 * Deepgram's socket; Google avatars come from googleusercontent. Inline scripts and styles stay allowed: Next's
 * bootstrap and tldraw's styles need them (a nonce would make every page dynamic). Dev adds eval for Fast Refresh.
 */
export const CSP = [
  "default-src 'self'",
  // blob: for the mic's AudioWorklet (src/ai/audio/capture.ts builds it as a blob); only our own scripts can make one.
  `script-src 'self' 'unsafe-inline' blob:${dev ? " 'unsafe-eval'" : ""} 'wasm-unsafe-eval'`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://cdn.tldraw.com https://*.googleusercontent.com",
  "font-src 'self' data: https://cdn.tldraw.com",
  `connect-src 'self' https://cdn.tldraw.com wss://api.deepgram.com${sentryConnect(process.env.NEXT_PUBLIC_SENTRY_DSN)}${dev ? " ws://localhost:* ws://127.0.0.1:*" : ""}`,
  "media-src 'self' blob: data:",
  "worker-src 'self' blob:",
  "frame-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  ...(dev ? [] : ["upgrade-insecure-requests"]),
].join("; ");

const config: NextConfig = {
  reactStrictMode: true,
  // This folder is the whole app (contracts/ and src/config are inside it): Turbopack watches only it, and Vercel
  // traces files from it. (Both pointed two folders up once, which on a laptop is the home folder.)
  turbopack: { root: ROOT },
  outputFileTracingRoot: ROOT,
  // Demo Packs are read by name at request time, which file tracing can't follow: ship them with the routes that
  // read them (on Vercel, files not traced are not deployed).
  outputFileTracingIncludes: { "/api/demo/pack": ["./demo-packs/*.json"], "/api/board/decide": ["./demo-packs/*.json"] },
  // The board moved to /board when setup took /: an old Demo Pack link keeps working, with its query. (A bare ?clean
  // has no value, which this matcher never matches: the setup page sends it on instead.)
  async redirects() {
    return [
      { source: "/", has: [{ type: "query", key: "pack" }], destination: "/board", permanent: false },
    ];
  },
  async headers() {
    return [
      // Share links are unlisted: never indexed, whatever the page says.
      { source: "/s/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "microphone=(self), camera=()" },
          { key: "Content-Security-Policy", value: CSP },
          ...(dev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]),
        ],
      },
    ];
  },
};

export default config;
