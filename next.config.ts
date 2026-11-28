import type { NextConfig } from "next";
import { fileURLToPath } from "node:url";

const config: NextConfig = {
  reactStrictMode: true,
  // contracts/ and the shared src/config live above this folder until the parts are merged.
  turbopack: { root: fileURLToPath(new URL("../..", import.meta.url)) },
  outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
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
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "microphone=(self), camera=()" },
        ],
      },
    ];
  },
};

export default config;
