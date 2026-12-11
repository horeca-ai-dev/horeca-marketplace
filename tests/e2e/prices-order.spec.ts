/**
 * D19-B1 — volume tiers and a buyer's own price from the cart to the placed order (stretch S1, ADR 017), through the
 * real screens. prices.spec.ts shows them on the product page; this test follows them into an order.
 *
 * Seed data (src/server/db/seed/prices.ts), Gastro Oprema (supplier-a), as Hotel Adriatik (buyer-hotel, which has an
 * active contract with Gastro Oprema, so the group is ordered directly — no card payment):
 *   - Barski blender B-15 (GO-1021): tiers from 5 pcs 179,00 € and from 10 pcs 169,00 €;
 *   - Barski frižider BF-2 (GO-1013), base 749,00 €: the hotel's own price 699,00 €.
 * In the cart the unit price follows the quantity (5 → 179,00 €, 10 → 169,00 €, „Količinska cijena“) and the fridge
 * shows „Vaša cijena“ 699,00 €; the checkout and the placed order carry the same prices.
 *
 * It places a REAL order in the database behind E2E_BASE_URL (playwright.config.ts) and takes 5 blenders and 1 fridge
 * from the mock supplier API's stock (20 and 5 at its start; restarting mock-services restores them).
 */
import { expect, test, type Locator, type Page } from "@playwright/test";
import { ACCOUNTS, addToCart, emptyCart, logIn } from "./helpers";

const SUPPLIER = "Gastro Oprema d.o.o.";
const BLENDER = "Barski blender Orjen Bar B-15, posuda 1,5 l";
const FRIDGE = "Barski frižider Komovi Frigo BF-2, staklena vrata, 220 l";

/** The unit price as the cart line shows it: „179,00 € / kom“. */
const unitPrice = (price: string) => new RegExp(`${price}\\s€\\s/\\skom`);
/** A line as the checkout and the order show it: „5 kom × 179,00 €“. */
const quantityPrice = (qty: number, price: string) =>
  new RegExp(`${qty}\\skom\\s×\\s${price}\\s€`);

const cartLine = (page: Page, name: string): Locator =>
  page.locator("[data-cart-line]").filter({ hasText: name });

async function setQuantity(line: Locator, qty: number) {
  const input = line.getByLabel("Količina (kom)");
  await input.fill(String(qty));
  await input.press("Tab");
  await expect(input).toHaveValue(String(qty));
}

test("tier and buyer prices follow the quantity in the cart and reach the order unchanged", async ({
  page,
}) => {
  await logIn(page, ACCOUNTS.buyerHotel);
  await emptyCart(page);

  await page.goto(`/kupac?q=${encodeURIComponent("Orjen Bar B-15")}`);
  await addToCart(page, BLENDER);
  await page.goto(`/kupac?q=${encodeURIComponent("Komovi Frigo BF-2")}`);
  await addToCart(page, FRIDGE);
  await page.goto("/kupac/korpa");

  // The fridge: the hotel's own price, with the base price next to it.
  const fridge = cartLine(page, FRIDGE);
  await expect(fridge.getByText(unitPrice("699,00"))).toBeVisible();
  await expect(fridge.getByText("Vaša cijena", { exact: true })).toBeVisible();
  await expect(fridge.getByText(/Osnovna cijena: 749,00\s€/)).toBeVisible();

  // The blender: the tier price follows the quantity (the server answers, the line changes).
  const blender = cartLine(page, BLENDER);
  await setQuantity(blender, 5);
  await expect(blender.getByText(unitPrice("179,00"))).toBeVisible();
  await expect(
    blender.getByText("Količinska cijena", { exact: true }),
  ).toBeVisible();
  await setQuantity(blender, 10);
  await expect(blender.getByText(unitPrice("169,00"))).toBeVisible();
  // Back to 5 for the order (the mock's stock of this blender is 20).
  await setQuantity(blender, 5);
  await expect(blender.getByText(unitPrice("179,00"))).toBeVisible();

  // Directly under the contract, as in direct-order.spec.ts.
  const direct = page
    .getByRole("radiogroup", { name: `Način kupovine — ${SUPPLIER}` })
    .getByRole("radio", { name: /Dobavljač Vam fakturiše direktno/ });
  await direct.check();
  await page.getByRole("link", { name: "Nastavite na porudžbinu" }).click();

  // Checkout: the same prices.
  await expect(page).toHaveURL(/\/kupac\/nova-porudzbina/);
  await expect(page.getByText(quantityPrice(5, "179,00"))).toBeVisible();
  await expect(page.getByText(quantityPrice(1, "699,00"))).toBeVisible();
  const submit = page.getByRole("button", {
    name: "Potvrdite porudžbinu (1 dobavljač)",
  });
  await expect(submit).toBeEnabled();
  await submit.click();

  await expect(page).toHaveURL(/\/kupac\/porudzbine\/[0-9a-f-]{36}\/potvrda/);
  const orderId = /porudzbine\/([0-9a-f-]{36})\//.exec(page.url())![1]!;

  // The placed order (My orders → its side panel): the lines keep the prices of the checkout.
  await page.goto(`/kupac/porudzbine?open=${orderId}`);
  await expect(page.getByText(quantityPrice(5, "179,00"))).toBeVisible();
  await expect(page.getByText(quantityPrice(1, "699,00"))).toBeVisible();
});
