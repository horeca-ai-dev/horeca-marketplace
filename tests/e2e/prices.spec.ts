/**
 * S1-A1 — buyer prices and volume tiers on the product page (stretch S1, ADR 017), read-only: nothing is ordered
 * and nothing is changed.
 *
 * Seed data (src/server/db/seed/prices.ts), Gastro Oprema (supplier-a):
 *   - Barski frižider BF-2 (GO-1013), base 749,00 €: Hotel Adriatik (buyer-hotel) has its own price, 699,00 €;
 *   - Radni sto RS-120 (GO-1004), base 289,00 €: tiers from 3 pcs 275,00 € and from 10 pcs 259,00 €.
 * The hotel sees „Vaša cijena“ with the base price next to it; Kafe Bar Lipa (buyer-cafe) sees only the base price
 * — a buyer never sees another buyer's price. Both see the tiers of GO-1004.
 *
 * It fails on purpose if somebody has deleted or changed these demo prices in the environment (seed again: the
 * seed restores a missing one, it does not overwrite a changed one).
 */
import { expect, test, type Page } from "@playwright/test";
import { ACCOUNTS, pageAs } from "./helpers";

const BUYER_CAFE = "buyer-cafe@demo.local"; // Kafe Bar Lipa — no contract, no own price
const FRIDGE = "Barski frižider Komovi Frigo BF-2, staklena vrata, 220 l";
const TABLE = "Radni sto Lovćen Inox RS-120, 1200 × 700 mm";

/** The catalogue → the tile's link → the product page. */
async function openProduct(page: Page, query: string, name: string) {
  await page.goto(`/kupac?q=${encodeURIComponent(query)}`);
  await page.getByRole("link", { name }).click();
  await expect(page).toHaveURL(/\/kupac\/proizvodi\/[0-9a-f-]{36}/);
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

test("a buyer price is shown to its buyer only", async ({ browser }) => {
  const hotel = await pageAs(browser, ACCOUNTS.buyerHotel);
  await openProduct(hotel, "Komovi Frigo BF-2", FRIDGE);
  await expect(hotel.getByText("Vaša cijena", { exact: true })).toBeVisible();
  // The space before € may be a no-break space.
  await expect(hotel.getByText(/^699,00\s€$/)).toBeVisible();
  await expect(hotel.getByText(/Osnovna cijena: 749,00\s€/)).toBeVisible();

  const cafe = await pageAs(browser, BUYER_CAFE);
  await openProduct(cafe, "Komovi Frigo BF-2", FRIDGE);
  await expect(cafe.getByText(/^749,00\s€$/)).toBeVisible();
  await expect(cafe.getByText("Vaša cijena", { exact: true })).toHaveCount(0);
  await expect(cafe.getByText(/Osnovna cijena/)).toHaveCount(0);
  await expect(cafe.getByText(/699,00/)).toHaveCount(0);
});

test("the product page lists the volume tiers", async ({ browser }) => {
  const cafe = await pageAs(browser, BUYER_CAFE);
  await openProduct(cafe, "Lovćen Inox RS-120", TABLE);
  await expect(cafe.getByText(/^289,00\s€$/)).toBeVisible();
  await expect(
    cafe.getByRole("heading", { name: "Količinske cijene" }),
  ).toBeVisible();
  const tiers = cafe.getByRole("listitem").filter({ hasText: /^od \d+ kom/ });
  await expect(tiers).toHaveCount(2);
  await expect(tiers.nth(0)).toContainText("od 3 kom");
  await expect(tiers.nth(0)).toContainText(/275,00\s€/);
  await expect(tiers.nth(1)).toContainText("od 10 kom");
  await expect(tiers.nth(1)).toContainText(/259,00\s€/);
});
