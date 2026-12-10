/**
 * D13-B3 — the Definition of Done of gate G3 (TASKS.md), through the real screens, one step after the other on ONE
 * order (the steps share it, so they run in order and stop at the first failure):
 *
 *   1. search: products of at least three suppliers; category, price and supplier filters narrow the list
 *   2. Hotel Adriatik orders from two suppliers at once: Gastro Oprema DIRECT (seeded active contract) and Stolni
 *      Servis on the PLATFORM — pays the card part with 4242 4242 4242 4242 on the gateway's hosted page → "Plaćeno"
 *   3. the buyer opens the order's pro-forma PDF
 *   4. each supplier sees only its own sub-order of that order
 *   5. Stolni Servis opens Gastro Oprema's sub-order by its real id → not found (404)
 *   6. a supplier asks for the order's pro-forma → not found (404)
 *   7. the admin sees the commission of each supplier's sub-order in that supplier's ledger
 *
 * It places a REAL order (and a mock card payment) in the environment behind E2E_BASE_URL, and needs its worker
 * (payment event, pro-forma PDF) and mock-services (stock, gateway) running. Every person has their own browser
 * context, so nobody logs out.
 */
import { expect, test, type Browser, type Page } from "@playwright/test";
import { ACCOUNTS, addToCart, emptyCart, pageAs } from "./helpers";

const GASTRO = "Gastro Oprema d.o.o.";
const STOLNI = "Stolni Servis d.o.o.";
/**
 * Products with a large starting stock in mock-services (src/server/db/seed/stock-data.ts: GO-1004 25, SS-2003 1200):
 * every run takes one of each from the mock's stock, which is in memory until it restarts.
 */
const DIRECT_PRODUCT = "Radni sto Lovćen Inox RS-120, 1200 × 700 mm";
const PLATFORM_PRODUCT = "Čaša za vodu Morača Staklo Izvor 300 ml";
/** The gateway's documented success card (mock-services). */
const TEST_CARD = "4242 4242 4242 4242";
const NOT_FOUND = "Stranica nije pronađena";

/** "1.234,56 € / kom bez PDV-a" → 1234.56 (the space before € is a no-break space, hence `\s`) */
const euros = (text: string) =>
  Number(
    (/([\d.]+,\d{2})\s€/.exec(text)?.[1] ?? "NaN")
      .replaceAll(".", "")
      .replace(",", "."),
  );

test.describe.serial("Definition of Done (G3)", () => {
  const pages: Page[] = [];
  let buyer: Page;
  const order = { id: "", number: "" };
  /** This order's sub-order as each supplier's list shows it. */
  const subOrders: Record<string, { id: string; number: string }> = {};

  const open = async (browser: Browser, email: string) => {
    const page = await pageAs(browser, email);
    pages.push(page);
    return page;
  };

  test.beforeAll(async ({ browser }) => {
    buyer = await open(browser, ACCOUNTS.buyerHotel);
    await emptyCart(buyer);
  });

  test.afterAll(async () => {
    for (const page of pages) await page.context().close();
  });

  test("1. search finds products of at least three suppliers and the filters narrow them", async () => {
    await buyer.goto("/kupac");
    // The supplier filter counts the products each supplier has in the result: at least three with some.
    const supplierFilter = buyer.getByRole("group", { name: "Dobavljač" });
    await expect(supplierFilter.getByRole("checkbox").first()).toBeVisible();
    // Each row: the name, then its count ("Gastro Oprema d.o.o." + "20").
    const withProducts = supplierFilter
      .getByRole("listitem")
      .filter({ hasText: /[1-9]\d*\s*$/ });
    expect(await withProducts.count()).toBeGreaterThanOrEqual(3);

    // Category, then a price limit, then one supplier.
    const category = buyer
      .getByRole("navigation", { name: "Kategorija" })
      .getByRole("link", { name: "Stolno posuđe i pribor" });
    await category.click();
    await expect(buyer).toHaveURL(/categoryId=/);

    const price = buyer.getByRole("group", { name: "Cijena bez PDV-a" });
    const beforePrice = buyer.url();
    await price.getByRole("textbox", { name: "Do (€)" }).fill("100");
    await price.getByRole("button", { name: "Primijenite" }).click();
    await expect.poll(() => buyer.url()).not.toBe(beforePrice);
    await expect(buyer).toHaveURL(/categoryId=/);

    await buyer.getByRole("checkbox", { name: STOLNI }).check();
    await expect(buyer.getByRole("checkbox", { name: STOLNI })).toBeChecked();

    const tiles = buyer
      .getByRole("region", { name: "Proizvodi" })
      .getByRole("article");
    await expect(tiles.first()).toBeVisible();
    for (const tile of await tiles.all()) {
      await expect(tile.getByText(STOLNI, { exact: true })).toBeVisible();
      // The price line: "10,80 € / kut." + "bez PDV-a" in its own element.
      const price = await tile
        .getByRole("paragraph")
        .filter({ hasText: /bez PDV-a$/ })
        .textContent();
      expect(euros(price ?? "")).toBeLessThanOrEqual(100);
    }

    // One of them goes into the cart for step 2 (Stolni Servis: no contract → platform).
    await addToCart(buyer, PLATFORM_PRODUCT);
  });

  test("2. one order in both modes; the card part is paid on the gateway's page", async () => {
    await buyer.goto(`/kupac?q=${encodeURIComponent("Lovćen Inox RS-120")}`);
    await addToCart(buyer, DIRECT_PRODUCT);

    await buyer.goto("/kupac/korpa");
    const mode = (supplier: string, title: RegExp) =>
      buyer
        .getByRole("radiogroup", { name: `Način kupovine — ${supplier}` })
        .getByRole("radio", { name: title });
    await mode(GASTRO, /Dobavljač Vam fakturiše direktno/).check();
    await mode(STOLNI, /Platite odmah karticom/).check();
    await expect(
      mode(GASTRO, /Dobavljač Vam fakturiše direktno/),
    ).toBeChecked();
    await expect(mode(STOLNI, /Platite odmah karticom/)).toBeChecked();
    await buyer.getByRole("link", { name: "Nastavite na porudžbinu" }).click();

    await expect(buyer).toHaveURL(/\/kupac\/nova-porudzbina/);
    const submit = buyer.getByRole("button", {
      name: "Potvrdite porudžbinu (2 dobavljača)",
    });
    await expect(submit).toBeEnabled();
    await submit.click();

    // The gateway's hosted card page (mock-services), then back to our return page and the confirmation.
    await expect(buyer).toHaveURL(/\/gateway\/pay\//);
    // The hosted page checks all four fields in the browser (D17-A3); only the card number is sent and decides.
    await buyer.getByLabel("Ime i prezime na kartici").fill("Test Kupac");
    await buyer.getByLabel("Broj kartice").fill(TEST_CARD);
    await buyer.getByLabel("Važi do (MM/GG)").fill("12/40");
    await buyer.getByLabel("CVC", { exact: true }).fill("123");
    await buyer.getByRole("button", { name: /^Platite / }).click();
    await expect(buyer).toHaveURL(
      /\/kupac\/porudzbine\/[0-9a-f-]{36}\/(placanje|potvrda)/,
    );
    // "Čekamo potvrdu" refreshes itself until the worker has booked the gateway's event.
    await expect(buyer).toHaveURL(/\/potvrda/, { timeout: 60_000 });
    order.id = /\/kupac\/porudzbine\/([0-9a-f-]{36})\//.exec(buyer.url())![1]!;
    const number = await buyer
      .getByText(/Broj porudžbine ORD-\d{4}-\d{6}/)
      .textContent();
    order.number = /ORD-\d{4}-\d{6}/.exec(number ?? "")![0];

    // The order's panel: the card part is paid; both suppliers, each in its mode.
    await buyer.goto(`/kupac/porudzbine?open=${order.id}`);
    const panel = buyer.getByRole("dialog");
    await expect(panel.getByText("Plaćeno").first()).toBeVisible();
    await expect(panel.getByText(GASTRO)).toBeVisible();
    await expect(panel.getByText(STOLNI)).toBeVisible();
  });

  test("3. the buyer opens the pro-forma PDF", async () => {
    const path = `/api/orders/${order.id}/invoice`;
    // The worker renders it after the order; until then the route answers 503 + Retry-After.
    await expect
      .poll(async () => (await buyer.request.get(path)).status(), {
        timeout: 60_000,
        intervals: [1_000, 2_000, 3_000],
      })
      .toBe(200);
    const pdf = await buyer.request.get(path);
    expect(pdf.headers()["content-type"]).toContain("application/pdf");
    expect((await pdf.body()).subarray(0, 5).toString()).toBe("%PDF-");

    // And the order panel links it.
    await buyer.goto(`/kupac/porudzbine?open=${order.id}`);
    await expect(
      buyer.getByRole("dialog").getByRole("link", { name: /\(PDF\)$/ }),
    ).toHaveAttribute("href", path);
  });

  test("4. each supplier sees only its own sub-order of the order", async ({
    browser,
  }) => {
    for (const email of [ACCOUNTS.supplierA, ACCOUNTS.supplierB]) {
      const page = await open(browser, email);
      await page.goto("/dobavljac/porudzbine");
      const ours = page
        .getByRole("table", { name: "Porudžbine kupaca" })
        .getByRole("link", { name: new RegExp(`^${order.number}-\\d+$`) });
      await expect(ours).toHaveCount(1);
      const href = (await ours.getAttribute("href")) ?? "";
      subOrders[email] = {
        id: /open=([0-9a-f-]{36})/.exec(href)![1]!,
        number: (await ours.textContent()) ?? "",
      };
    }
    expect(subOrders[ACCOUNTS.supplierA]!.number).not.toBe(
      subOrders[ACCOUNTS.supplierB]!.number,
    );
  });

  test("5. supplier B opens supplier A's sub-order by its real id → not found", async () => {
    const supplierB = pages.at(-1)!;
    await supplierB.goto(
      `/dobavljac/porudzbine?open=${subOrders[ACCOUNTS.supplierA]!.id}`,
    );
    // The area's not-found page and nothing of the sub-order. The HTTP status is 200, not 404: the page has a
    // loading.tsx, so Next.js has started streaming before the read fails, and then marks the page `noindex`
    // instead (found 05.12.2026 — load-page.ts says "HTTP 404"; a route handler such as the invoice in step 6
    // does answer 404).
    await expect(
      supplierB.getByRole("heading", { name: NOT_FOUND }),
    ).toBeVisible();
    await expect(
      supplierB.locator('meta[name="robots"]').first(),
    ).toHaveAttribute("content", /noindex/);
    await expect(
      supplierB.getByText(subOrders[ACCOUNTS.supplierA]!.number),
    ).toHaveCount(0);
  });

  test("6. a supplier asks for the order's pro-forma → not found", async () => {
    for (const page of pages.slice(-2)) {
      const response = await page.request.get(
        `/api/orders/${order.id}/invoice`,
      );
      expect(response.status()).toBe(404);
    }
  });

  test("7. the admin sees the commission of each supplier's sub-order", async ({
    browser,
  }) => {
    const admin = await open(browser, ACCOUNTS.admin);
    for (const [email, supplier] of [
      [ACCOUNTS.supplierA, GASTRO],
      [ACCOUNTS.supplierB, STOLNI],
    ] as const) {
      await admin.goto("/admin/provizija");
      await admin
        .getByRole("table", { name: "Dobavljači i stanja" })
        .getByRole("link", { name: supplier })
        .click();
      await expect(
        admin.getByRole("heading", { level: 1, name: supplier }),
      ).toBeVisible();
      await expect(
        admin
          .getByRole("table", { name: "Knjiženja dobavljača" })
          .getByRole("row", {
            name: new RegExp(`Provizija ${subOrders[email]!.number} `),
          }),
      ).toBeVisible();
    }
  });
});
