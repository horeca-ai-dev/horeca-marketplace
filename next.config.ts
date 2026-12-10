import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { LEGACY_REDIRECTS } from "./src/lib/routes/legacy-redirects";
import { SECURITY_HEADERS } from "./src/lib/security/headers";

// Loads src/i18n/request.ts (locale, time zone, messages) for every request.
const withNextIntl = createNextIntlPlugin();

const nextConfig: NextConfig = {
  // CLAUDE.md: Cache Components off — every page is dynamic.
  cacheComponents: false,
  // One image for staging and production; the Docker image runs .next/standalone/server.js.
  output: "standalone",
  // No "X-Powered-By: Next.js".
  poweredByHeader: false,
  // The fixed security headers, on every response (D14-A1; README → "Security headers"). The
  // Content-Security-Policy needs a nonce per request, so src/proxy.ts sets it.
  async headers() {
    return [{ source: "/:path*", headers: [...SECURITY_HEADERS] }];
  },
  // The English page addresses from before D18-A2 → the Montenegrin ones, permanently (308). Checked before the
  // proxy and the pages; the query string is passed through.
  async redirects() {
    return LEGACY_REDIRECTS.map((entry) => ({ ...entry, permanent: true }));
  },
  experimental: {
    serverActions: {
      // Hosts (from the browser's Origin header) allowed to invoke Server Actions behind our proxies.
      allowedOrigins: [
        "horeca.bogdandelic.online",
        "staging.horeca.bogdandelic.online",
      ],
    },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default withNextIntl(nextConfig);
