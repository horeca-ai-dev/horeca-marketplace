/**
 * S5-A1 / S5-A2 — a request for quote from start to order, through the real screens (stretch S5, ADR 019).
 *
 * Seed data (src/server/db/seed): Hotel Adriatik (buyer-hotel) has an ACTIVE contract with Gastro Oprema
 * (supplier-a); Stolni Servis (supplier-b) is another approved supplier. The test:
 *   the buyer sends an RFQ to Gastro Oprema only → Stolni Servis, not invited, gets the 404 page for its address →
 *   Gastro Oprema finds it in its inbox and quotes → the buyer sees the quote, accepts it DIRECTLY (offered because
 *   of the contract) → the RFQ is closed, the quote accepted, and the order it links exists.
 *
 * It leaves REAL data in the database behind E2E_BASE_URL on every run (nothing of it can be deleted): one closed
 * RFQ with one invitation and one accepted quote, and one direct order — a sub-order of Gastro Oprema with its
 * commission entry in the ledger. Same kind of leftover as direct-order.spec.ts. The card (platform) accept is not
 * driven here: it needs the gateway's hosted page (manual test script).
 */
import { expect, test, type Page } from "@playwright/test";
import { ACCOUNTS, pageAs } from "./helpers";

const SUPPLIER = "Gastro Oprema d.o.o.";

/**
 * A toast's visible text. The toast is in the page twice — its description and a screen-reader live region
 * ("Notification …") — so a toast is always looked up by its description, never with a page-wide getByText.
 */
const toast = (page: Page, text: string | RegExp) =>
  page.locator('[data-slot="toast-description"]').filter({ hasText: text });

test("a buyer sends an RFQ, the invited supplier quotes, the buyer accepts directly", async ({
  browser,
}) => {
  // Unique per run: the supplier finds the RFQ by its title.
  const title = `E2E zahtjev ${Date.now()}`;

  // ── The buyer sends the RFQ. ──
  const buyer = await pageAs(browser, ACCOUNTS.buyerHotel);
  await buyer.goto("/kupac/zahtjevi");
  await expect(
    buyer.getByRole("heading", { level: 1, name: "Zahtjevi za ponudu" }),
  ).toBeVisible();
  await buyer.getByRole("link", { name: "Novi zahtjev" }).click();
  await expect(buyer).toHaveURL(/\/kupac\/zahtjevi\/novi$/);

  await buyer.getByLabel("Naziv").fill(title);
  await buyer.getByLabel("Količina").fill("40");
  // The earliest day the form allows: today in Podgorica, whatever this machine's time zone is.
  const due = buyer.getByLabel("Rok za ponude");
  await due.fill((await due.getAttribute("min")) ?? "");
  await buyer.getByRole("checkbox", { name: new RegExp(SUPPLIER) }).click();
  await expect(buyer.getByText("Izabrano: 1 od 5.")).toBeVisible();
  await buyer.getByRole("button", { name: "Pošaljite zahtjev" }).click();

  // Its own page: the title, the number, open, and the invited supplier without a quote.
  await expect(buyer).toHaveURL(/\/kupac\/zahtjevi\/[0-9a-f-]{36}$/);
  await expect(
    buyer.getByRole("heading", { level: 1, name: title }),
  ).toBeVisible();
  await expect(
    buyer.getByText(/Zahtjev za ponudu RFQ-\d{4}-\d{6}/),
  ).toBeVisible();
  const rfqId = new URL(buyer.url()).pathname.split("/").pop()!;
  const supplierRow = buyer.getByRole("row").filter({ hasText: SUPPLIER });
  await expect(supplierRow).toContainText("Bez ponude");

  // ── A supplier that was not invited cannot open it. ──
  const stranger = await pageAs(browser, ACCOUNTS.supplierB);
  await stranger.goto(`/dobavljac/zahtjevi/${rfqId}`);
  await expect(
    stranger.getByRole("heading", { name: "Stranica nije pronađena" }),
  ).toBeVisible();
  await stranger.goto("/dobavljac/zahtjevi");
  await expect(stranger.getByText(title)).toHaveCount(0);

  // ── The invited supplier quotes. ──
  const supplier = await pageAs(browser, ACCOUNTS.supplierA);
  await supplier.goto("/dobavljac/zahtjevi");
  await supplier.getByRole("link", { name: title }).click();
  await expect(supplier).toHaveURL(new RegExp(`/dobavljac/zahtjevi/${rfqId}$`));
  await expect(supplier.getByText("Hotel Adriatik d.o.o.")).toBeVisible();

  await supplier.getByLabel("Cijena po jedinici bez PDV-a").fill("12,50");
  await supplier.getByLabel("Stopa PDV-a").click();
  await supplier.getByRole("option", { name: "21 %" }).click();
  await supplier.getByLabel("Rok isporuke (u danima)").fill("3");
  const validUntil = supplier.getByLabel("Ponuda važi do");
  await validUntil.fill((await validUntil.getAttribute("max")) ?? "");
  await supplier.getByRole("button", { name: "Pošaljite ponudu" }).click();

  // The form is replaced by the sent quote; a second quote is not possible.
  await expect(toast(supplier, "Ponuda je poslata.")).toBeVisible();
  const ownQuote = supplier.locator('[data-slot="own-quote"]');
  await expect(ownQuote).toContainText("Poslata");
  // 40 × 12,50 € = 500,00 € net; 21 % VAT = 105,00 €; computed by the server.
  await expect(ownQuote).toContainText("605,00");
  await expect(
    supplier.getByRole("button", { name: "Pošaljite ponudu" }),
  ).toHaveCount(0);

  // ── The buyer compares and accepts directly. ──
  await buyer.reload();
  await expect(supplierRow).toContainText("Poslata");
  await expect(supplierRow).toContainText("12,50");
  await buyer
    .getByRole("button", { name: `Prihvatite ponudu: ${SUPPLIER}` })
    .click();
  const dialog = buyer.getByRole("dialog");
  await expect(
    dialog.getByText(`Prihvatate ponudu: ${SUPPLIER}`),
  ).toBeVisible();
  // Offered, and chosen by default, only under the active contract.
  const direct = dialog.getByRole("radio", {
    name: "Dobavljač Vam fakturiše direktno",
  });
  await expect(direct).toBeEnabled();
  await expect(direct).toBeChecked();
  await dialog
    .getByRole("button", { name: "Prihvatite ponudu i naručite" })
    .click();

  // The RFQ is closed, the quote accepted, and the order is linked.
  await expect(
    toast(
      buyer,
      /Ponuda je prihvaćena\. Porudžbina ORD-\d{4}-\d{6} je kreirana\./,
    ),
  ).toBeVisible();
  await expect(supplierRow).toContainText("Prihvaćena");
  await expect(buyer.getByText("Zatvoren", { exact: true })).toBeVisible();
  await expect(
    buyer.getByRole("button", { name: "Zatvorite zahtjev" }),
  ).toHaveCount(0);
  await expect(
    buyer.getByRole("button", { name: /^Prihvatite ponudu:/ }),
  ).toHaveCount(0);

  const orderLink = buyer.getByRole("link", { name: /^ORD-\d{4}-\d{6}$/ });
  const orderNumber = (await orderLink.textContent()) ?? "";
  await orderLink.click();
  await expect(buyer).toHaveURL(/\/kupac\/porudzbine\?open=[0-9a-f-]{36}$/);
  await expect(buyer.getByText(orderNumber).first()).toBeVisible();

  // ── The supplier sees what became of its quote. ──
  await supplier.reload();
  await expect(ownQuote).toContainText("Prihvaćena");
  await expect(
    supplier.getByText("Kupac je prihvatio Vašu ponudu."),
  ).toBeVisible();
});
