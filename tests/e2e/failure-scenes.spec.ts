/**
 * D15-B1 — the failure scenes of the demo script (TASKS.md → Final demo script, 5), through the real screens:
 *
 *   a. a declined card leaves the card part unpaid; „Platite ponovo" with the success card pays it
 *   b. a forged payment callback is refused (401)
 *   c. a replayed callback is ignored: the order stays „Plaćeno" (no second booking → it never turns `refund_due`)
 *   d. a supplier whose stock API is down blocks only its own group: the rest is ordered, its line stays in the cart
 *
 * c and d need a set-up the server does not have, so they are SKIPPED unless tests/e2e/env.ts says it exists: c the
 * mock gateway's admin (never public on the server), d mock-services started with Hotel Tekstil "down". Both work
 * locally and on the laptop fallback (README → Testing). Payment expiry is not here: it takes 30 minutes —
 * tests/integration/payment-expire.test.ts covers it.
 *
 * Every scene places a REAL order in the environment behind E2E_BASE_URL (the buyer is Hotel Adriatik).
 */
import { createHmac } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { e2eEnv } from "./env";
import { ACCOUNTS, addToCart, emptyCart, logIn } from "./helpers";

/** Stolni Servis (no contract with the hotel → card): SS-2003, 1200 in the mock's starting stock. */
const CARD_PRODUCT = "Čaša za vodu Morača Staklo Izvor 300 ml";
/** Gastro Oprema (active contract → direct): GO-1010, 18 in the mock's starting stock. */
const DIRECT_PRODUCT = "Radni sto Lovćen Inox RS-160, 1600 × 700 mm";
/** Hotel Tekstil: HT-3001 — the supplier that is "down" in scene d. */
const DOWN_PRODUCT = "Stolnjak Bjelasica Tekstil Damast 140 × 140 cm, bijeli";
const GASTRO = "Gastro Oprema d.o.o.";
/** The gateway's documented test cards (mock-services). */
const SUCCESS_CARD = "4242 4242 4242 4242";
const DECLINED_CARD = "4000 0000 0000 0002";

/** Cart with one card product → checkout → the gateway's hosted page. */
async function cardOrderToGateway(page: Page) {
  await emptyCart(page);
  await page.goto(`/kupac?q=${encodeURIComponent("Morača Staklo Izvor")}`);
  await addToCart(page, CARD_PRODUCT);
  await page.goto("/kupac/korpa");
  await page.getByRole("link", { name: "Nastavite na porudžbinu" }).click();
  await expect(page).toHaveURL(/\/kupac\/nova-porudzbina/);
  await page
    .getByRole("button", { name: "Potvrdite porudžbinu (1 dobavljač)" })
    .click();
  await expect(page).toHaveURL(/\/gateway\/pay\//);
}

async function payOnGateway(page: Page, card: string) {
  // The hosted page checks all four fields in the browser (D17-A3); only the card number is sent and decides.
  await page.getByLabel("Ime i prezime na kartici").fill("Test Kupac");
  await page.getByLabel("Broj kartice").fill(card);
  await page.getByLabel("Važi do (MM/GG)").fill("12/40");
  await page.getByLabel("CVC", { exact: true }).fill("123");
  await page.getByRole("button", { name: /^Platite / }).click();
}

/** Back from the gateway with the success card: waits for the confirmation; answers the order's id. */
async function confirmedOrderId(page: Page): Promise<string> {
  // "Čekamo potvrdu" refreshes itself until the worker has booked the gateway's event.
  await expect(page).toHaveURL(/\/potvrda/, { timeout: 60_000 });
  return /\/kupac\/porudzbine\/([0-9a-f-]{36})\//.exec(page.url())![1]!;
}

async function expectPaid(page: Page, orderId: string) {
  await page.goto(`/kupac/porudzbine?open=${orderId}`);
  await expect(
    page.getByRole("dialog").getByText("Plaćeno").first(),
  ).toBeVisible();
}

test.describe.serial("Failure scenes (D15-B1)", () => {
  test.beforeEach(async ({ page }) => {
    await logIn(page, ACCOUNTS.buyerHotel);
  });

  test("a. a declined card: the card part stays unpaid; „Platite ponovo“ with the success card pays it", async ({
    page,
  }) => {
    await cardOrderToGateway(page);
    await payOnGateway(page, DECLINED_CARD);

    await expect(page).toHaveURL(
      /\/kupac\/porudzbine\/[0-9a-f-]{36}\/placanje/,
    );
    await expect(
      page.getByRole("heading", { name: "Kartica je odbijena" }),
    ).toBeVisible();
    // The button is rendered on the server: a click before React has hydrated the page does nothing (seen 06.12).
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Platite ponovo" }).click();

    await expect(page).toHaveURL(/\/gateway\/pay\//);
    await payOnGateway(page, SUCCESS_CARD);
    await expectPaid(page, await confirmedOrderId(page));
  });

  test("b. a forged payment callback is refused with 401", async ({
    request,
  }) => {
    const body = JSON.stringify({
      id: "evt_e2e_forged",
      type: "payment.succeeded",
      data: { paymentId: "pay_e2e_forged", status: "succeeded" },
    });
    const t = Math.floor(Date.now() / 1000);
    // Signed with a secret that is not the gateway's.
    const v1 = createHmac("sha256", "not-the-gateway-secret")
      .update(`${t}.${body}`)
      .digest("hex");
    const response = await request.post("/api/payments/callback", {
      headers: {
        "content-type": "application/json",
        "gateway-signature": `t=${t},v1=${v1}`,
      },
      data: body,
    });
    expect(response.status()).toBe(401);
  });

  test("c. a replayed callback is ignored: the order stays paid", async ({
    page,
    playwright,
  }) => {
    test.skip(
      !e2eEnv.gatewayAdmin,
      "needs the mock gateway's admin: E2E_GATEWAY_ADMIN_URL / _USER / _PASS (README → Testing)",
    );
    const admin = e2eEnv.gatewayAdmin!;

    await cardOrderToGateway(page);
    await payOnGateway(page, SUCCESS_CARD);
    const orderId = await confirmedOrderId(page);

    // "Replay last callback": the gateway sends this payment's event again, with the same event id.
    const gateway = await playwright.request.newContext({
      httpCredentials: {
        username: admin.username,
        password: admin.password,
        origin: new URL(admin.url).origin,
      },
    });
    const replay = await gateway.post(`${admin.url}/replay-last-callback`);
    expect(replay.status()).toBe(200);
    expect(await replay.text()).toContain("delivered (2xx)");
    await gateway.dispose();

    // A second booking would make the order `refund_due` („Povraćaj je u toku"). Give the worker time to process the
    // replayed event, then the order must still be just paid.
    await page.waitForTimeout(5_000);
    await expectPaid(page, orderId);
    await expect(
      page.getByRole("dialog").getByText("Povraćaj je u toku"),
    ).toHaveCount(0);
  });

  test("d. a supplier whose stock API is down blocks only its own group", async ({
    page,
  }) => {
    test.skip(
      e2eEnv.supplierDown !== "demo-supplier-c",
      "needs mock-services with Hotel Tekstil down: E2E_SUPPLIER_DOWN=demo-supplier-c (README → Testing)",
    );

    await emptyCart(page);
    await page.goto(`/kupac?q=${encodeURIComponent("Lovćen Inox RS-160")}`);
    await addToCart(page, DIRECT_PRODUCT);
    await page.goto(
      `/kupac?q=${encodeURIComponent("Bjelasica Tekstil Damast")}`,
    );
    await addToCart(page, DOWN_PRODUCT);

    await page.goto("/kupac/korpa");
    await page
      .getByRole("radiogroup", { name: `Način kupovine — ${GASTRO}` })
      .getByRole("radio", { name: /Dobavljač Vam fakturiše direktno/ })
      .check();
    await page.getByRole("link", { name: "Nastavite na porudžbinu" }).click();

    // The checkout asks every supplier's API: Hotel Tekstil does not answer.
    await expect(page).toHaveURL(/\/kupac\/nova-porudzbina/);
    await expect(
      page.getByText(/^Dostupnost nepoznata: dobavljač trenutno ne odgovara/),
    ).toBeVisible();
    const submit = page.getByRole("button", {
      name: "Potvrdite porudžbinu (1 dobavljač)",
    });
    await expect(submit).toBeEnabled();
    await submit.click();
    await expect(page).toHaveURL(/\/kupac\/porudzbine\/[0-9a-f-]{36}\/potvrda/);
    await expect(page.getByText(GASTRO)).toBeVisible();

    // Hotel Tekstil's line was not ordered: it is still in the cart.
    await page.goto("/kupac/korpa");
    await expect(page.getByText(DOWN_PRODUCT)).toBeVisible();
    await emptyCart(page);
  });
});
