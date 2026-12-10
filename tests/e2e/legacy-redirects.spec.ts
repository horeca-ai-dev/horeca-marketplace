/**
 * D18-A2 — the English page addresses from before the Montenegrin ones still land: the running app answers each
 * with a permanent redirect (308) to the new address, the query string included. The table and its matching are
 * unit-tested (src/lib/routes/legacy-redirects.test.ts); this asks the real server, through the proxies.
 *
 * Read-only: no login, no data. Redirects are checked before the login guard, so no session is needed.
 */
import { expect, test } from "@playwright/test";

const ORDER = "00000000-0000-4000-8000-000000000001";

const CASES: [from: string, to: string][] = [
  ["/login", "/prijava"],
  // A set-password link from an e-mail sent before the deploy ends here, with its token.
  ["/reset-password?token=tok123", "/nova-lozinka?token=tok123"],
  // An order e-mail's link.
  [`/buyer/orders?open=${ORDER}`, `/kupac/porudzbine?open=${ORDER}`],
  // A card payment started before the deploy: the gateway's return address.
  [
    `/buyer/orders/${ORDER}/payment?payment=pay_1&status=succeeded`,
    `/kupac/porudzbine/${ORDER}/placanje?payment=pay_1&status=succeeded`,
  ],
  ["/supplier/products/new", "/dobavljac/proizvodi/novi"],
  ["/admin/commission", "/admin/provizija"],
];

for (const [from, to] of CASES) {
  test(`${from} → 308 ${to}`, async ({ request, baseURL }) => {
    const response = await request.get(from, { maxRedirects: 0 });
    expect(response.status()).toBe(308);
    const location = new URL(response.headers().location ?? "", baseURL);
    expect(location.pathname + location.search).toBe(to);
  });
}

test("an old link without a session ends on the login page", async ({
  page,
}) => {
  await page.goto(`/buyer/orders?open=${ORDER}`);
  await expect(page).toHaveURL(/\/prijava$/);
  await expect(
    page.getByRole("button", { name: "Prijavite se" }),
  ).toBeVisible();
});

test("the admin area itself is not redirected", async ({ request }) => {
  // /admin kept its name: without a session the guard answers (307 to the login), not the redirect table.
  const response = await request.get("/admin", { maxRedirects: 0 });
  expect(response.status()).toBe(307);
  expect(response.headers().location).toMatch(/\/prijava$/);
});
