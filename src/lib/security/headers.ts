/**
 * The security headers of every response of the web app (D14-A1; README → "Security headers").
 *
 * Two kinds:
 *   - SECURITY_HEADERS: fixed values, set for every path by `headers()` in next.config.ts — pages, route
 *     handlers (media, PDF, CSV) and static files alike.
 *   - contentSecurityPolicy(): differs per request (the nonce), so src/proxy.ts sets it, on pages only.
 *
 * Not here on purpose: Strict-Transport-Security. TLS ends at an external proxy we do not control; with
 * HSTS a lapsed certificate there would lock browsers out with no way to click through.
 *
 * Mailpit (/_mail/) and the mock gateway's card page are not served by Next.js: they send their own headers.
 */

export const SECURITY_HEADERS: ReadonlyArray<{ key: string; value: string }> = [
  // A response is what its Content-Type says: no sniffing an upload into a script.
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Other sites learn our origin at most, never a path (order ids, search terms).
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Nothing of ours is shown in a frame; for responses without the CSP (route handlers) and old browsers.
  { key: "X-Frame-Options", value: "DENY" },
  // Browser features the app never uses, switched off for it and for anything it could embed.
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
  },
];

/**
 * The Content-Security-Policy of a page.
 *
 * - script-src: only scripts that carry this request's nonce, and what those load ('strict-dynamic').
 *   Next.js reads the nonce from the REQUEST header the proxy sets and puts it on its own scripts, which
 *   works because every page is rendered per request. 'self' is only for browsers without 'strict-dynamic'.
 * - style-src 'unsafe-inline': we render `style` attributes (filter tree indent, upload progress) and Radix
 *   injects <style> elements (scroll lock, Select); a nonce does not cover attributes.
 * - img-src: product images come from our own /media route (never from Garage directly); `data:` for
 *   small inline images. No `blob:` — nothing creates object URLs.
 * - connect-src 'self': Server Actions and Better Auth's client are same-origin fetches.
 * - form-action 'self': every form posts to its own page. The card gateway is reached by a script
 *   navigation (window.location.assign), which no directive restricts.
 * - `dev` (the `next dev` server only): React needs eval for its debugging aids, and hot reload a WebSocket.
 */
export function contentSecurityPolicy({
  nonce,
  dev,
}: {
  nonce: string;
  dev: boolean;
}): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self'${dev ? " ws:" : ""}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** 128 random bits, base64 — new for every request. */
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}
