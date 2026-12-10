import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";
import { proxy } from "./proxy";

const CSP = "content-security-policy";

function request(cookie?: string, path = "/kupac/porudzbine") {
  return new NextRequest(`http://localhost:3000${path}`, {
    headers: cookie ? { cookie } : {},
  });
}

const nonceOf = (policy: string | null) => /'nonce-([^']+)'/.exec(policy!)?.[1];

describe("proxy: login redirect", () => {
  it("redirects a request without a session cookie to /prijava", () => {
    const response = proxy(request());
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(
      "http://localhost:3000/prijava",
    );
  });

  it("ignores unrelated cookies", () => {
    expect(proxy(request("theme=dark")).headers.get("location")).toBe(
      "http://localhost:3000/prijava",
    );
  });

  it.each([
    "/kupac",
    "/kupac/",
    "/kupac/porudzbine",
    "/dobavljac",
    "/dobavljac/proizvodi",
    "/admin",
    "/admin/porudzbine",
  ])("guards %s", (path) => {
    expect(proxy(request(undefined, path)).status).toBe(307);
  });

  it.each(["better-auth.session_token", "__Secure-better-auth.session_token"])(
    "lets a request with %s through (the layout validates it)",
    (name) => {
      const response = proxy(request(`${name}=abc.def`));
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("x-middleware-next")).toBe("1");
    },
  );

  // The area is a whole first segment: a longer word that starts like an area is not in it.
  it.each([
    "/prijava",
    "/registracija",
    "/",
    "/kupaci",
    "/kupac-akcije",
    "/dobavljaci",
    "/administracija",
  ])("does not redirect %s, which is outside the areas", (path) => {
    const response = proxy(request(undefined, path));
    expect(response.headers.get("location")).toBeNull();
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });
});

describe("proxy: Content-Security-Policy", () => {
  it("sends the policy with a nonce to the browser", () => {
    const policy = proxy(request(undefined, "/prijava")).headers.get(CSP);
    expect(policy).toContain("default-src 'self'");
    expect(nonceOf(policy)).toMatch(/^[A-Za-z0-9+/]{22}==$/);
  });

  it("hands the same policy to the renderer on the request", () => {
    const response = proxy(request(undefined, "/prijava"));
    // How NextResponse.next({ request }) carries overridden request headers.
    expect(response.headers.get(`x-middleware-request-${CSP}`)).toBe(
      response.headers.get(CSP),
    );
  });

  it("uses a new nonce for every request", () => {
    const first = proxy(request(undefined, "/prijava")).headers.get(CSP);
    const second = proxy(request(undefined, "/prijava")).headers.get(CSP);
    expect(nonceOf(first)).not.toBe(nonceOf(second));
  });

  it("covers the areas too", () => {
    const response = proxy(request("better-auth.session_token=abc.def"));
    expect(response.headers.get(CSP)).toContain("'strict-dynamic'");
  });
});
