/**
 * S2-A1 — product compare (stretch S2), read-only: nothing is ordered and nothing is changed on the server (the
 * selection lives in the tab's sessionStorage).
 *
 * Seed data, Gastro Oprema (supplier-a): Barski frižider BF-2 (GO-1013) and Radni sto RS-120 (GO-1004) — two
 * categories, so the table is the union of their attributes. Hotel Adriatik (buyer-hotel) has its own price for
 * the fridge (src/server/db/seed/prices.ts): the compare page shows it as „Vaša cijena“.
 */
import { expect, test, type Page } from "@playwright/test";
import { ACCOUNTS, pageAs } from "./helpers";

const FRIDGE = "Barski frižider Komovi Frigo BF-2, staklena vrata, 220 l";
const TABLE = "Radni sto Lovćen Inox RS-120, 1200 × 700 mm";

/** Opens the catalogue with a search (a full page load) and ticks the product's „Uporedite“. */
async function select(page: Page, query: string, name: string) {
  await page.goto(`/kupac?q=${encodeURIComponent(query)}`);
  await page.getByRole("checkbox", { name: `Uporedite: ${name}` }).check();
}

test("a buyer selects two products and compares them side by side", async ({
  browser,
}) => {
  const page = await pageAs(browser, ACCOUNTS.buyerHotel);
  await page.goto("/kupac");
  await expect(
    page.getByText("Za poređenje izaberite do 4 proizvoda."),
  ).toBeVisible();

  await select(page, "Komovi Frigo BF-2", FRIDGE);
  await expect(
    page.getByText(
      "Za poređenje izabrano: 1 od 4. Izaberite još jedan proizvod.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Uporedite izabrane" }),
  ).toHaveCount(0);

  // The selection survives a new page load in the same tab.
  await select(page, "Lovćen Inox RS-120", TABLE);
  await expect(page.getByText("Za poređenje izabrano: 2 od 4.")).toBeVisible();

  await page.getByRole("link", { name: "Uporedite izabrane" }).click();
  await expect(page).toHaveURL(
    /\/kupac\/poredjenje\?p=[0-9a-f-]{36},[0-9a-f-]{36}$/,
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "Poređenje proizvoda" }),
  ).toBeVisible();

  const table = page.getByRole("table", { name: "Poređenje: 2 proizvoda" });
  await expect(table.getByRole("columnheader", { name: FRIDGE })).toBeVisible();
  await expect(table.getByRole("columnheader", { name: TABLE })).toBeVisible();
  const price = table.getByRole("row", { name: /^Cijena bez PDV-a/ });
  await expect(price).toContainText("Razlikuje se");
  // The hotel's own price for the fridge, the base price for the table.
  await expect(price).toContainText("Vaša cijena");
  await expect(price).toContainText(/699,00\s€/);
  await expect(price).toContainText(/Osnovna cijena: 749,00\s€/);
  await expect(price).toContainText(/289,00\s€/);
  // Two categories: a product without an attribute of the other has a gap.
  await expect(table.getByText("Nema podatka").first()).toBeAttached();

  await page
    .getByRole("button", { name: `Uklonite iz poređenja: ${TABLE}` })
    .click();
  await expect(
    page.getByText("Za poređenje izaberite najmanje dva proizvoda u katalogu."),
  ).toBeVisible();

  // The removed product left the selection too; „Poništite izbor“ empties it.
  await page.getByRole("link", { name: "Otvorite katalog" }).click();
  await expect(
    page.getByText(
      "Za poređenje izabrano: 1 od 4. Izaberite još jedan proizvod.",
    ),
  ).toBeVisible();
  await page.getByRole("button", { name: "Poništite izbor" }).click();
  await expect(
    page.getByText("Za poređenje izaberite do 4 proizvoda."),
  ).toBeVisible();
});
