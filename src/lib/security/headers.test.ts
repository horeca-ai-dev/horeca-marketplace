import { describe, expect, it } from "vitest";
import {
  SECURITY_HEADERS,
  contentSecurityPolicy,
  createNonce,
} from "./headers";

const directives = (csp: string) =>
  Object.fromEntries(
    csp.split("; ").map((d) => {
      const [name, ...values] = d.split(" ");
      return [name, values.join(" ")];
    }),
  );

describe("contentSecurityPolicy", () => {
  const production = directives(
    contentSecurityPolicy({ nonce: "abc", dev: false }),
  );

  it("allows scripts by nonce only", () => {
    expect(production["script-src"]).toBe(
      "'self' 'nonce-abc' 'strict-dynamic'",
    );
  });

  it("never allows inline scripts or eval outside the dev server", () => {
    expect(production["script-src"]).not.toContain("unsafe");
    expect(production["connect-src"]).toBe("'self'");
  });

  it("keeps everything else on our own origin", () => {
    expect(production).toMatchObject({
      "default-src": "'self'",
      "img-src": "'self' data:",
      "font-src": "'self'",
      "object-src": "'none'",
      "base-uri": "'self'",
      "form-action": "'self'",
      "frame-ancestors": "'none'",
    });
  });

  it("adds eval and the hot-reload socket for the dev server", () => {
    const dev = directives(contentSecurityPolicy({ nonce: "abc", dev: true }));
    expect(dev["script-src"]).toBe(
      "'self' 'nonce-abc' 'strict-dynamic' 'unsafe-eval'",
    );
    expect(dev["connect-src"]).toBe("'self' ws:");
  });
});

describe("createNonce", () => {
  it("is 16 random bytes in base64, different every time", () => {
    const a = createNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(createNonce()).not.toBe(a);
  });
});

describe("SECURITY_HEADERS", () => {
  it("has the four fixed headers and no HSTS", () => {
    expect(SECURITY_HEADERS.map((h) => h.key)).toEqual([
      "X-Content-Type-Options",
      "Referrer-Policy",
      "X-Frame-Options",
      "Permissions-Policy",
    ]);
  });
});
