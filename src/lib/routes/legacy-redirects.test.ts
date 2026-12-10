/**
 * The old English addresses still land on a page (D18-A2). The table is matched here the way Next.js matches it:
 * with the path-to-regexp build that Next.js itself uses for `redirects()`, first match wins. The query string is
 * not part of the matching — Next.js passes it through — so `resolve` carries it over the same way.
 *
 * What this cannot show is the HTTP answer itself (308 and the Location header): tests/e2e/legacy-redirects.spec.ts
 * asks the running app for that.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { LEGACY_REDIRECTS } from "./legacy-redirects";

type Params = Record<string, string | string[]>;
type PathToRegexp = {
  match: (source: string) => (path: string) => { params: Params } | false;
  compile: (destination: string) => (params: Params) => string;
};
const { match, compile } = createRequire(import.meta.url)(
  "next/dist/compiled/path-to-regexp",
) as PathToRegexp;

/** Where an address ends up after ONE pass over the table, or `null` when no entry matches it. */
function resolve(url: string): string | null {
  const [path = "", query] = url.split("?");
  for (const { source, destination } of LEGACY_REDIRECTS) {
    const found = match(source)(path);
    if (found) {
      const target = compile(destination)(found.params);
      return query === undefined ? target : `${target}?${query}`;
    }
  }
  return null;
}

const ORDER = "00000000-0000-4000-8000-000000000001";
const PRODUCT = "00000000-0000-4000-8000-000000000002";
const SUPPLIER = "00000000-0000-4000-8000-000000000003";

/** Every page the app had under an English address, with the address it has now. */
const PAGES: [from: string, to: string][] = [
  ["/login", "/prijava"],
  ["/register", "/registracija"],
  ["/forgot-password", "/zaboravljena-lozinka"],
  ["/reset-password", "/nova-lozinka"],
  ["/complete-setup", "/podesavanje-firme"],
  ["/buyer", "/kupac"],
  [`/buyer/products/${PRODUCT}`, `/kupac/proizvodi/${PRODUCT}`],
  ["/buyer/cart", "/kupac/korpa"],
  ["/buyer/checkout", "/kupac/nova-porudzbina"],
  ["/buyer/orders", "/kupac/porudzbine"],
  [`/buyer/orders/${ORDER}/confirmation`, `/kupac/porudzbine/${ORDER}/potvrda`],
  [`/buyer/orders/${ORDER}/payment`, `/kupac/porudzbine/${ORDER}/placanje`],
  ["/buyer/contracts", "/kupac/ugovori"],
  ["/buyer/company", "/kupac/firma"],
  ["/supplier", "/dobavljac"],
  ["/supplier/products", "/dobavljac/proizvodi"],
  ["/supplier/products/new", "/dobavljac/proizvodi/novi"],
  [
    `/supplier/products/${PRODUCT}/edit`,
    `/dobavljac/proizvodi/${PRODUCT}/izmjena`,
  ],
  ["/supplier/import", "/dobavljac/uvoz"],
  ["/supplier/orders", "/dobavljac/porudzbine"],
  ["/supplier/contracts", "/dobavljac/ugovori"],
  ["/supplier/ledger", "/dobavljac/finansije"],
  ["/supplier/company", "/dobavljac/firma"],
  ["/admin/suppliers", "/admin/dobavljaci"],
  ["/admin/suppliers/new", "/admin/dobavljaci/novi"],
  ["/admin/categories", "/admin/kategorije"],
  ["/admin/commission", "/admin/provizija"],
  [`/admin/commission/${SUPPLIER}`, `/admin/provizija/${SUPPLIER}`],
  ["/admin/orders", "/admin/porudzbine"],
];

describe("legacy redirects: every old page address", () => {
  it.each(PAGES)("%s → %s", (from, to) => {
    expect(resolve(from)).toBe(to);
  });
});

describe("legacy redirects: the query string survives", () => {
  it.each([
    // A set-password or reset link that is already in somebody's inbox: Better Auth redirects to the old page.
    ["/reset-password?token=tok123", "/nova-lozinka?token=tok123"],
    [
      "/reset-password?error=INVALID_TOKEN",
      "/nova-lozinka?error=INVALID_TOKEN",
    ],
    // The order and contract e-mails.
    [`/buyer/orders?open=${ORDER}`, `/kupac/porudzbine?open=${ORDER}`],
    [`/supplier/orders?open=${ORDER}`, `/dobavljac/porudzbine?open=${ORDER}`],
    [
      "/supplier/contracts?status=requested",
      "/dobavljac/ugovori?status=requested",
    ],
    // A card payment started before the deploy: the gateway returns to the old payment page.
    [
      `/buyer/orders/${ORDER}/payment?payment=pay_1&status=succeeded`,
      `/kupac/porudzbine/${ORDER}/placanje?payment=pay_1&status=succeeded`,
    ],
    ["/buyer?q=maslinovo+ulje", "/kupac?q=maslinovo+ulje"],
    ["/login?notice=password-reset", "/prijava?notice=password-reset"],
  ])("%s → %s", (from, to) => {
    expect(resolve(from)).toBe(to);
  });
});

describe("legacy redirects: an unknown old address stays in its area", () => {
  it("is answered by the area's own 404, behind its guard", () => {
    expect(resolve("/buyer/no-such/page")).toBe("/kupac/no-such/page");
    expect(resolve("/supplier/no-such")).toBe("/dobavljac/no-such");
  });
});

describe("legacy redirects: what is not redirected", () => {
  it.each([
    "/",
    "/admin",
    "/admin/no-such-page",
    "/api/auth/reset-password/tok123",
    "/api/payments/callback",
    `/api/orders/${ORDER}/invoice`,
    "/media/products/1/320.webp",
    "/gateway/pay/pay_1",
    "/dev/style",
    "/dev/orders/payment",
    // A longer word is another address, not an old area.
    "/buyers",
    "/suppliers/sup-a/stock",
    "/loginx",
  ])("%s", (url) => {
    expect(resolve(url)).toBeNull();
  });
});

describe("legacy redirects: no loops and no chains", () => {
  const destinations = [
    ...PAGES.map(([, to]) => to),
    ...LEGACY_REDIRECTS.map(({ destination }) =>
      // The destination pattern itself, with sample values in its parameters.
      compile(destination)({
        productId: PRODUCT,
        orderId: ORDER,
        supplierId: SUPPLIER,
        path: ["a", "b"],
      }),
    ),
  ];

  it.each([...new Set(destinations)])(
    "%s is not redirected again",
    (destination) => {
      expect(resolve(destination)).toBeNull();
    },
  );

  it("no source is listed twice", () => {
    const sources = LEGACY_REDIRECTS.map(({ source }) => source);
    expect(new Set(sources).size).toBe(sources.length);
  });
});

describe("legacy redirects: every destination is a page of the app", () => {
  const APP = resolvePath(dirname(fileURLToPath(import.meta.url)), "../../app");

  /** The folder of a URL segment below `dir`: by name, or a `[param]` folder; route groups `(x)` are looked into. */
  function step(dir: string, segment: string): string[] {
    const entries = readdirSync(dir).filter((name) =>
      statSync(join(dir, name)).isDirectory(),
    );
    const groups = entries
      .filter((name) => name.startsWith("("))
      .flatMap((name) => step(join(dir, name), segment));
    const exact = entries.includes(segment) ? [join(dir, segment)] : [];
    const dynamic = entries
      .filter((name) => /^\[[^.\]]+\]$/.test(name))
      .map((name) => join(dir, name));
    // A static folder wins over a dynamic one, as in Next.js.
    return [...(exact.length > 0 ? exact : dynamic), ...groups];
  }

  /** Does the folder hold a page, directly or in a route group? */
  function hasPage(dir: string): boolean {
    if (existsSync(join(dir, "page.tsx"))) return true;
    return readdirSync(dir).some(
      (name) => name.startsWith("(") && hasPage(join(dir, name)),
    );
  }

  function isPage(url: string): boolean {
    let dirs = [APP];
    for (const segment of url.split("/").filter(Boolean)) {
      dirs = dirs.flatMap((dir) => step(dir, segment));
    }
    return dirs.some(hasPage);
  }

  it.each(PAGES.map(([, to]) => to))("%s", (to) => {
    expect(isPage(to)).toBe(true);
  });

  it("the check itself tells a page from no page", () => {
    expect(isPage("/kupac/korpa")).toBe(true);
    expect(isPage("/kupac/cart")).toBe(false);
    expect(isPage("/buyer")).toBe(false);
  });
});
