/**
 * D10-B2 — the happy path of a DIRECT order under an active contract, through the real screens.
 *
 * Seed data (src/server/db/seed): Hotel Adriatik (buyer-hotel) has an ACTIVE contract with Gastro Oprema
 * (supplier-a, demo-supplier-a in the mock stock API). The test:
 *   logs in as the hotel's owner → empties the cart → finds a Gastro Oprema product in the catalogue, where every
 *   product shows a stock badge → adds it → in the cart the group's purchase mode is "direct" → checkout → places
 *   the order → the confirmation page shows the order number and the direct mode.
 *
 * It places a REAL order in the database behind E2E_BASE_URL (playwright.config.ts).
 */
import { expect, test, type Page } from "@playwright/test";
import { e2eEnv } from "./env";

const BUYER = "buyer-hotel@demo.local";
const SUPPLIER = "Gastro Oprema d.o.o.";
const PRODUCT = "Kombinovana pećnica Lovćen Inox KP-6, 6 × GN 1/1";
/** The stock badge's labels (status.stock): one of them on every tile. */
const STOCK_BADGE =
  /^(Na stanju|Malo na stanju|Nema na stanju|Dostupnost nepoznata)$/;

async function logIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("E-mail adresa").fill(BUYER);
  await page.getByLabel("Lozinka", { exact: true }).fill(e2eEnv.password());
  await page.getByRole("button", { name: "Prijavite se" }).click();
  await expect(page).toHaveURL(/\/buyer(\/|\?|$)/);
}

/** Starts from an empty cart, whatever an earlier run (or a person) left in it. */
async function emptyCart(page: Page) {
  await page.goto("/buyer/cart");
  const remove = page.getByRole("button", { name: /^Uklonite iz korpe/ });
  while ((await remove.count()) > 0) {
    const before = await remove.count();
    await remove.first().click();
    await expect(remove).toHaveCount(before - 1);
  }
  await expect(page.getByText("Vaša korpa je prazna.")).toBeVisible();
}

test("a buyer orders directly from a supplier it has an active contract with", async ({
  page,
}) => {
  await logIn(page);
  await emptyCart(page);

  // Catalogue: the product is there, and every tile carries a stock badge.
  await page.goto(`/buyer?q=${encodeURIComponent("Lovćen Inox KP-6")}`);
  const add = page.getByRole("button", { name: `Dodajte u korpu: ${PRODUCT}` });
  await expect(add).toBeVisible();
  const tiles = page.getByRole("button", { name: /^Dodajte u korpu: / });
  const badges = page.getByText(STOCK_BADGE);
  await expect(badges.first()).toBeVisible();
  expect(await badges.count()).toBeGreaterThanOrEqual(await tiles.count());

  await add.click();
  await expect(page.getByText(`Dodato u korpu: ${PRODUCT}`)).toBeVisible();
  await page.getByRole("link", { name: "Pregledajte korpu" }).click();
  await expect(page).toHaveURL(/\/buyer\/cart/);

  // Cart: the supplier's group, bought directly under the contract.
  const modes = page.getByRole("radiogroup", {
    name: `Način kupovine — ${SUPPLIER}`,
  });
  const direct = modes.getByRole("radio", {
    name: /Dobavljač Vam fakturiše direktno/,
  });
  // Offered only under an active contract (otherwise disabled with the reason).
  await expect(direct).toBeEnabled();
  await direct.check();
  await expect(direct).toBeChecked();
  await page.getByRole("link", { name: "Nastavite na porudžbinu" }).click();

  // Checkout: one supplier, confirm.
  await expect(page).toHaveURL(/\/buyer\/checkout/);
  const submit = page.getByRole("button", {
    name: "Potvrdite porudžbinu (1 dobavljač)",
  });
  // Enabled only when the supplier's stock API answered and the group can be ordered.
  await expect(submit).toBeEnabled();
  await submit.click();

  // Confirmation: the order number and the direct mode.
  await expect(page).toHaveURL(/\/buyer\/orders\/[0-9a-f-]{36}\/confirmation/);
  await expect(
    page.getByRole("heading", { name: "Porudžbina je primljena" }),
  ).toBeVisible();
  await expect(page.getByText(/Broj porudžbine ORD-\d{4}-\d{6}/)).toBeVisible();
  await expect(page.getByText(SUPPLIER)).toBeVisible();
  await expect(
    page.getByText(
      "Dobavljač Vam fakturiše direktno po uslovima Vašeg ugovora. Plaćate dobavljaču, ne platformi.",
    ),
  ).toBeVisible();
});
