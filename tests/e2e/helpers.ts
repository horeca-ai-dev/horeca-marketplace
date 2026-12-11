/**
 * Shared steps of the E2E tests (D10-B2, D13-B3): logging in as a seeded demo account, emptying the cart, adding a
 * product. They drive the real screens with the texts a user sees (messages/sr-Latn-ME.json), so a changed label
 * fails here on purpose.
 */
import { expect, type Browser, type Page } from "@playwright/test";
import { e2eEnv } from "./env";

/** The seed's demo accounts (README → Demo accounts). */
export const ACCOUNTS = {
  admin: "admin@demo.local",
  supplierA: "supplier-a@demo.local", // Gastro Oprema d.o.o.
  supplierB: "supplier-b@demo.local", // Stolni Servis d.o.o.
  buyerHotel: "buyer-hotel@demo.local", // Hotel Adriatik d.o.o. — active contract with Gastro Oprema
} as const;

/** Where each kind of account lands after logging in. */
const AREA = /\/(kupac|dobavljac|admin)(\/|\?|$)/;

export async function logIn(page: Page, email: string) {
  await page.goto("/prijava");
  await page.getByLabel("E-mail adresa").fill(email);
  await page.getByLabel("Lozinka", { exact: true }).fill(e2eEnv.password());
  await page.getByRole("button", { name: "Prijavite se" }).click();
  await expect(page).toHaveURL(AREA);
}

/** A fresh browser context (its own cookies) logged in as `email`: several people in one test, no logging out. */
export async function pageAs(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await logIn(page, email);
  return page;
}

/**
 * A toast, by its visible text. A toast is in the page twice — its description and a screen-reader live region
 * ("Notification …") — so a page-wide `getByText` of its text matches two elements whenever both are there
 * (a strict mode violation that depends on timing). A toast is always looked up through this helper; an
 * assertion on page text that a toast can also contain is scoped to its region (a dialog, a row) instead.
 * Only for what `notify` shows: the add-to-cart confirmation, for one, is the cart drawer's text (addToCart).
 */
export const toast = (page: Page, text: string | RegExp) =>
  page.locator('[data-slot="toast-description"]').filter({ hasText: text });

/** Starts from an empty cart, whatever an earlier run (or a person) left in it. */
export async function emptyCart(page: Page) {
  await page.goto("/kupac/korpa");
  const remove = page.getByRole("button", { name: /^Uklonite iz korpe/ });
  while ((await remove.count()) > 0) {
    const before = await remove.count();
    await remove.first().click();
    await expect(remove).toHaveCount(before - 1);
  }
  await expect(page.getByText("Vaša korpa je prazna.")).toBeVisible();
}

/** Clicks "Dodajte" on the tile of `product` (already on a catalogue page) and waits for the confirmation. */
export async function addToCart(page: Page, product: string) {
  await page
    .getByRole("button", { name: `Dodajte u korpu: ${product}` })
    .click();
  // Not a toast: the cart drawer opens and its description names the product (CartDrawer) — one element.
  await expect(
    page.getByRole("dialog").getByText(`Dodato u korpu: ${product}`),
  ).toBeVisible();
}
