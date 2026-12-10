/**
 * proxy.ts (Next.js 16's name for middleware) — D5-A2, D14-A1. Two jobs, for pages only:
 *
 * 1. One cheap, optimistic check: a request into an area WITHOUT a Better Auth session cookie is sent
 *    to /prijava before any rendering. The cookie is not validated here (no database, no Better Auth
 *    instance) — a present but expired or forged cookie passes, and the area layout's requireArea()
 *    makes the real decision. Nothing else may rely on this (CLAUDE.md rule 6).
 *    getSessionCookie() also finds the `__Secure-` prefixed cookie used over HTTPS.
 *
 * 2. The Content-Security-Policy with a fresh nonce (src/lib/security/headers.ts). It is set twice:
 *    on the REQUEST, where Next.js reads the nonce and puts it on its own scripts while rendering,
 *    and on the RESPONSE, for the browser. The fixed security headers come from next.config.ts.
 */
import { getSessionCookie } from "better-auth/cookies";
import { type NextRequest, NextResponse } from "next/server";
import { isDevServer } from "@/env.core";
import { contentSecurityPolicy, createNonce } from "@/lib/security/headers";

const CSP = "Content-Security-Policy";
// A whole first segment: /kupac and /kupac/… are in the area, /kupaci is not.
const AREA = /^\/(kupac|dobavljac|admin)(\/|$)/;

export function proxy(request: NextRequest) {
  if (AREA.test(request.nextUrl.pathname) && !getSessionCookie(request))
    return NextResponse.redirect(new URL("/prijava", request.url));

  const policy = contentSecurityPolicy({
    nonce: createNonce(),
    dev: isDevServer(),
  });
  const headers = new Headers(request.headers);
  headers.set(CSP, policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set(CSP, policy);
  return response;
}

export const config = {
  // Every page. Not: route handlers (/api, /media — they answer files and JSON, never a document
  // that runs scripts) and Next's static files.
  matcher: ["/((?!api/|media/|_next/static|_next/image|favicon.ico).*)"],
};
