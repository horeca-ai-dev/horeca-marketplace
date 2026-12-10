import { describe, expect, it } from "vitest";
import {
  renderOrderConfirmation,
  renderSupplierNewSubOrder,
  type OrderConfirmationInput,
  type SupplierNewSubOrderInput,
} from "./order";

const BUYER_URL = "https://horeca.test/kupac/porudzbine/ord-1";
const INVOICE_URL = "https://horeca.test/api/orders/ord-1/invoice";
const SUPPLIER_URL = "https://horeca.test/dobavljac/porudzbine";
// 30.11.2026 23:30 UTC is already 01.12.2026 in Podgorica: the date must follow APP_TIME_ZONE.
const PLACED_AT = new Date("2026-11-30T23:30:00Z");

const delivery = {
  label: "Restoran Čardak",
  address_line: "Njegoševa 12",
  city: "Podgorica",
  postal_code: "81000",
  country: "ME",
  contact_name: "Đorđe Šćekić",
  contact_phone: "+382 67 123 456",
};

const buyer = {
  legal_name: "Hotel Čaplja d.o.o.",
  tax_id: "02345678",
  vat_number: "30/31-12345-6",
  address_line: "Bulevar Svetog Petra Cetinjskog 1",
  city: "Podgorica",
  postal_code: "81000",
  country: "ME",
};

// Amounts as money.ts would have stored them: VAT per line rounded, totals = sums of the rounded lines.
const kafa = {
  sku: "KAF-001",
  name: "Kafa espresso 1 kg",
  unit: "kg",
  quantity: 3,
  unitPriceCents: 1850,
  vatRateBps: 2100,
  lineNetCents: 5550,
};
const secer = {
  sku: "SEC-010",
  name: "Šećer u kesicama",
  unit: "box",
  quantity: 2,
  unitPriceCents: 1200,
  vatRateBps: 700,
  lineNetCents: 2400,
};
const ulje = {
  sku: "ULJ-500",
  name: "Maslinovo ulje Žuta Greda",
  unit: "l",
  quantity: 5,
  unitPriceCents: 999,
  vatRateBps: 2100,
  lineNetCents: 4995,
};

const confirmation: OrderConfirmationInput = {
  order: {
    number: "ORD-2026-000042",
    placedAt: PLACED_AT,
    netCents: 12945,
    vatCents: 2383,
    grossCents: 15328,
  },
  delivery,
  subOrders: [
    {
      number: "ORD-2026-000042-1",
      supplierName: "Đurđevak d.o.o.",
      mode: "direct",
      netCents: 7950,
      vatCents: 1334,
      grossCents: 9284,
      lines: [kafa, secer],
    },
    {
      number: "ORD-2026-000042-2",
      supplierName: "Primorka Žabljak",
      mode: "platform",
      netCents: 4995,
      vatCents: 1049,
      grossCents: 6044,
      lines: [ulje],
    },
  ],
  url: BUYER_URL,
  invoiceUrl: INVOICE_URL,
};

const newSubOrder = (
  over: Partial<SupplierNewSubOrderInput["subOrder"]> = {},
): SupplierNewSubOrderInput => ({
  subOrder: {
    number: "ORD-2026-000042-2",
    mode: "platform",
    netCents: 4995,
    vatCents: 1049,
    grossCents: 6044,
    createdAt: PLACED_AT,
    ...over,
  },
  buyer,
  delivery,
  lines: [ulje],
  url: SUPPLIER_URL,
});

describe("renderOrderConfirmation", () => {
  it("has a Montenegrin subject with the order number, the date in Podgorica time and the delivery location", async () => {
    const mail = await renderOrderConfirmation(confirmation);
    expect(mail.subject).toBe("Primili smo Vašu porudžbinu ORD-2026-000042");
    expect(mail.html).toContain('lang="sr-Latn-ME"');
    for (const text of [mail.html, mail.text]) {
      expect(text).toContain("Datum porudžbine: 01.12.2026");
      expect(text).toContain("Restoran Čardak");
      expect(text).toContain("Njegoševa 12");
      expect(text).toContain("81000 Podgorica");
      expect(text).toContain("Kontakt: Đorđe Šćekić, +382 67 123 456");
    }
  });

  it("shows each sub-order by supplier with its number, mode, lines and net / VAT / gross", async () => {
    const mail = await renderOrderConfirmation(confirmation);
    for (const text of [mail.html, mail.text]) {
      expect(text).toContain("Đurđevak d.o.o.");
      expect(text).toContain("Porudžbina ORD-2026-000042-1");
      expect(text).toContain("Primorka Žabljak");
      expect(text).toContain("Porudžbina ORD-2026-000042-2");
      // Lines: name, SKU, quantity with the short unit, net unit price, VAT rate, line net.
      expect(text).toContain("Kafa espresso 1 kg");
      expect(text).toContain("KAF-001 · 3 kg × 18,50 € · PDV 21 %");
      expect(text).toContain("SEC-010 · 2 kut. × 12,00 € · PDV 7 %");
      expect(text).toContain("ULJ-500 · 5 l × 9,99 € · PDV 21 %");
      expect(text).toContain("55,50 €");
      // Sub-order and order amounts.
      for (const amount of [
        "79,50",
        "13,34",
        "92,84",
        "49,95",
        "10,49",
        "60,44",
      ]) {
        expect(text).toContain(`${amount} €`);
      }
      expect(text).toContain("Ukupno za porudžbinu");
      for (const amount of ["129,45", "23,83", "153,28"]) {
        expect(text).toContain(`${amount} €`);
      }
    }
    // The order of the blocks: supplier 1, supplier 2, then the total.
    const at = (s: string) => mail.text.indexOf(s);
    expect(at("Đurđevak d.o.o.")).toBeLessThan(at("Primorka Žabljak"));
    expect(at("Primorka Žabljak")).toBeLessThan(at("Ukupno za porudžbinu"));
  });

  it("names each mode in the cart's own words, not a second phrasing", async () => {
    const mail = await renderOrderConfirmation(confirmation);
    for (const text of [mail.html, mail.text]) {
      expect(text).toContain("Način kupovine: Direktno");
      expect(text).toContain("Dobavljač Vam fakturiše direktno");
      expect(text).toContain(
        "Plaćate dobavljaču po uslovima Vašeg ugovora. Platforma Vam ne naplaćuje ništa.",
      );
      expect(text).toContain("Način kupovine: Kartica");
      expect(text).toContain("Platite odmah karticom");
    }
    // Direct block before the card block, each with its own mode.
    const at = (s: string) => mail.text.indexOf(s);
    expect(at("Dobavljač Vam fakturiše direktno")).toBeLessThan(
      at("Primorka Žabljak"),
    );
    expect(at("Platite odmah karticom")).toBeGreaterThan(
      at("Primorka Žabljak"),
    );
  });

  it("links to the order page: the button and the visible fallback", async () => {
    const mail = await renderOrderConfirmation(confirmation);
    expect(mail.html.split(`href="${BUYER_URL}"`).length - 1).toBe(2);
    expect(mail.text).toContain(BUYER_URL);
    expect(mail.text).toContain("Pogledajte porudžbinu");
  });

  it("links the pro-forma PDF when the order has a card part, and says nothing of it otherwise", async () => {
    const mail = await renderOrderConfirmation(confirmation);
    expect(mail.html).toContain(`href="${INVOICE_URL}"`);
    expect(mail.text).toContain("Predračun za dio koji plaćate karticom (PDF)");
    const direct = await renderOrderConfirmation({
      ...confirmation,
      invoiceUrl: null,
    });
    expect(direct.html).not.toContain("/invoice");
    expect(direct.text).not.toContain("Predračun");
  });

  it("leaves out the contact line when the location has none", async () => {
    const mail = await renderOrderConfirmation({
      ...confirmation,
      delivery: { ...delivery, contact_name: null, contact_phone: null },
    });
    expect(mail.text).not.toContain("Kontakt:");
  });

  it("escapes HTML in names (user input)", async () => {
    const mail = await renderOrderConfirmation({
      ...confirmation,
      delivery: { ...delivery, label: "<script>alert(1)</script>" },
      subOrders: [
        {
          ...confirmation.subOrders[0]!,
          supplierName: "<b>Firma</b>",
          lines: [{ ...kafa, name: "<img src=x>" }],
        },
      ],
    });
    expect(mail.html).not.toContain("<script>");
    expect(mail.html).not.toContain("<b>Firma</b>");
    expect(mail.html).not.toContain("<img src=x>");
    expect(mail.html).toContain("&lt;script&gt;");
  });
});

describe("renderSupplierNewSubOrder", () => {
  it("has the sub-order number and the buyer in the subject, and the buyer's data from its snapshot", async () => {
    const mail = await renderSupplierNewSubOrder(newSubOrder());
    expect(mail.subject).toBe(
      "Nova porudžbina ORD-2026-000042-2: Hotel Čaplja d.o.o.",
    );
    expect(mail.html).toContain('lang="sr-Latn-ME"');
    for (const text of [mail.html, mail.text]) {
      expect(text).toContain(
        "kupac Hotel Čaplja d.o.o. je poručio Vaše proizvode",
      );
      expect(text).toContain("PIB: 02345678");
      expect(text).toContain("PDV broj: 30/31-12345-6");
      expect(text).toContain(
        "Bulevar Svetog Petra Cetinjskog 1, 81000 Podgorica",
      );
      expect(text).toContain("Restoran Čardak");
      expect(text).toContain("Datum porudžbine: 01.12.2026");
    }
  });

  it("shows only its own lines and amounts", async () => {
    const mail = await renderSupplierNewSubOrder(newSubOrder());
    for (const text of [mail.html, mail.text]) {
      expect(text).toContain("ULJ-500 · 5 l × 9,99 € · PDV 21 %");
      expect(text).toContain("Ukupno za ovu porudžbinu");
      for (const amount of ["49,95", "10,49", "60,44"]) {
        expect(text).toContain(`${amount} €`);
      }
    }
  });

  it("never shows another supplier's data or the order total", async () => {
    const mail = await renderSupplierNewSubOrder(newSubOrder());
    for (const text of [mail.subject, mail.html, mail.text]) {
      // The other sub-order of the same order (fixtures above): its supplier, number, lines and amounts.
      expect(text).not.toContain("Đurđevak");
      expect(text).not.toContain("ORD-2026-000042-1");
      expect(text).not.toContain("KAF-001");
      expect(text).not.toContain("Šećer");
      expect(text).not.toContain("92,84");
      // The order's totals.
      expect(text).not.toContain("129,45");
      expect(text).not.toContain("153,28");
      expect(text).not.toContain("Ukupno za porudžbinu");
    }
  });

  it("platform: the badge's mode name and what it means for the supplier (sent only once paid)", async () => {
    const mail = await renderSupplierNewSubOrder(newSubOrder());
    for (const text of [mail.html, mail.text]) {
      expect(text).toContain("Način kupovine: Kartica");
      expect(text).toContain("Kupac je platio karticom");
      expect(text).toContain(
        "platforma Vam isplaćuje iznos umanjen za proviziju",
      );
      expect(text).toContain("Porudžbinu možete pripremiti.");
      expect(text).not.toContain("fakturišete direktno");
    }
  });

  it("direct: the supplier invoices the buyer under the contract", async () => {
    const mail = await renderSupplierNewSubOrder(
      newSubOrder({ mode: "direct" }),
    );
    for (const text of [mail.html, mail.text]) {
      expect(text).toContain("Način kupovine: Direktno");
      expect(text).toContain("Vi mu fakturišete direktno");
      expect(text).not.toContain("karticom");
    }
  });

  it("leaves out the VAT number when the buyer has none", async () => {
    const mail = await renderSupplierNewSubOrder({
      ...newSubOrder(),
      buyer: { ...buyer, vat_number: null },
    });
    expect(mail.text).not.toContain("PDV broj");
  });

  it("links to the supplier's sub-orders", async () => {
    const mail = await renderSupplierNewSubOrder(newSubOrder());
    expect(mail.html.split(`href="${SUPPLIER_URL}"`).length - 1).toBe(2);
  });
});

describe("both order e-mails", () => {
  it('plain text: table cells stay apart (html-to-text would otherwise glue them: "Neto79,50 €")', async () => {
    const mail = await renderOrderConfirmation(confirmation);
    expect(mail.text).toMatch(/Stavka +Neto\n/);
    expect(mail.text).toMatch(/Kafa espresso 1 kg +55,50\u00a0€/);
    expect(mail.text).toMatch(
      /Neto +79,50\u00a0€\nPDV +13,34\u00a0€\nUkupno sa PDV-om +92,84\u00a0€/,
    );
    expect(mail.text).not.toMatch(/(Neto|PDV|PDV-om)\d/);
  });

  it("are complete: no leftover keys or placeholders, no HTML in the plain text, an unknown unit shown as stored", async () => {
    const odd = { ...ulje, unit: "paleta" };
    for (const mail of [
      await renderOrderConfirmation(confirmation),
      await renderSupplierNewSubOrder({ ...newSubOrder(), lines: [odd] }),
      await renderSupplierNewSubOrder(newSubOrder({ mode: "direct" })),
    ]) {
      for (const text of [mail.subject, mail.html, mail.text]) {
        expect(text).not.toMatch(
          /\{(number|buyer|total|suppliers|date|sku|unit|mode|contact)\}|order\.|cart\.|status\.|catalogue\./,
        );
      }
      expect(mail.text).not.toMatch(/<[a-z!/][^>]*>/i);
      expect(mail.html).toContain("HoReCa Marketplace");
    }
    const withOdd = await renderSupplierNewSubOrder({
      ...newSubOrder(),
      lines: [odd],
    });
    expect(withOdd.text).toContain("5 paleta × 9,99");
  });
});
