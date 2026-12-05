import { describe, expect, it } from "vitest";
import { formatMoney } from "@/lib/format";
import type { ProformaContent } from "@/lib/schemas/proforma";
import { fixtureInvoice } from "./fixture";
import { loadInvoiceFonts } from "./fonts";
import { renderInvoiceHtml } from "./invoice-html";

// Not real fonts: the template only embeds the strings.
const FONTS = { latin: "TEFUSU4=", latinExt: "RVhU" };
const money = (cents: number) => formatMoney(BigInt(cents));
const contentOf = (invoice: ReturnType<typeof fixtureInvoice>) =>
  invoice.contentSnapshot as ProformaContent;

describe("renderInvoiceHtml", () => {
  const invoice = fixtureInvoice();
  const out = renderInvoiceHtml(invoice, FONTS);

  it("prints the title, the pro-forma notice and the invoice's own data", () => {
    expect(out).toContain("<h1>Predračun</h1>");
    expect(out).toContain("PRO-FORMA — nije fiskalni račun");
    expect(out).toContain("<title>Predračun PF-2026-000042</title>");
    expect(out).toContain("ORD-2026-000042");
    expect(out).toContain("2026000042");
    expect(out).toContain("IBAN: ME25000000000000000001");
    expect(out).toContain("Banka: Demo banka a.d.");
    expect(out).toContain("PDV broj: 30/31-12345-6");
  });

  it("prints dates in Podgorica's time zone, the due date as stored", () => {
    // issued_at 04.12 23:30 UTC is 05.12 in Podgorica; due_date is a plain date.
    expect(out).toContain("05.12.2026");
    expect(out).toContain("13.12.2026");
  });

  it("prints every section and line with the stored amounts, and calculates nothing", () => {
    const { sections } = contentOf(invoice);
    expect(sections.flatMap((s) => s.lines).length).toBeGreaterThan(40);
    for (const section of sections) {
      // The same words as the order screens' „Ovaj dio porudžbine".
      expect(out).toContain(`Dio porudžbine br. ${section.sub_order_number}`);
      expect(out).toContain(money(section.gross_cents));
      for (const line of section.lines) {
        expect(out).toContain(line.sku);
        expect(out).toContain(money(line.unit_price_cents));
        expect(out).toContain(money(line.gross_cents));
      }
    }
    expect(out).not.toContain("Broj: ORD-");
    expect(out).toContain(`${money(invoice.grossCents)}</td>`);
    expect(out).toContain(money(invoice.netCents));
    expect(out).toContain(money(invoice.vatCents));
    for (const rate of ["0 %", "7 %", "15 %", "21 %"]) {
      expect(out).toContain(`<td>${rate}</td>`);
    }
    // The totals are printed from the row even when they do not match the lines.
    const odd = renderInvoiceHtml({ ...invoice, grossCents: 1 }, FONTS);
    expect(odd).toContain(`${money(1)}</td>`);
  });

  it("prints the buyer's country by name, an unknown code as stored", () => {
    const withCountry = (country: string) =>
      renderInvoiceHtml(
        {
          ...invoice,
          buyerSnapshot: { ...(invoice.buyerSnapshot as object), country },
        },
        FONTS,
      );
    expect(out).toMatch(/85340 Herceg Novi, Crna Gora\s*<\/p>/);
    expect(withCountry("MK")).toMatch(/Herceg Novi, Sjeverna Makedonija\s*</);
    expect(withCountry("ZZ")).toMatch(/Herceg Novi, ZZ\s*</);
    // Not a country code: never looked up in the catalogue, printed (escaped) as stored.
    expect(withCountry("ME.x")).toMatch(/Herceg Novi, ME\.x\s*</);
  });

  it("the fixture has a line and a section total above 100.000 €", () => {
    const [first] = contentOf(invoice).sections;
    expect(first!.gross_cents).toBeGreaterThan(100_000_00);
    expect(first!.lines.some((line) => line.gross_cents > 100_000_00)).toBe(
      true,
    );
    expect(first!.gross_cents).toBeLessThan(1_000_000_00);
  });

  it("a known unit gets its short label, an unknown one is printed as stored", () => {
    const content = structuredClone(contentOf(invoice));
    content.sections[0]!.lines[0]!.unit = "paleta";
    const html = renderInvoiceHtml(
      { ...invoice, contentSnapshot: content },
      FONTS,
    );
    expect(out).toMatch(/\d+ kom\s*<\/td>/);
    expect(html).toMatch(/\d+ paleta\s*<\/td>/);
  });

  it("leaves out the VAT number line when there is none", () => {
    // The fixture's issuer has none, its buyer has one.
    expect(out.match(/PDV broj:/g)).toHaveLength(1);
  });

  it("escapes every string of the row (names and addresses are typed by users)", () => {
    const PAYLOAD = `</td></style><img src=x onerror="alert(1)"><script>'&`;
    const poison = (value: unknown): unknown => {
      if (typeof value === "string") return PAYLOAD;
      if (Array.isArray(value)) return value.map(poison);
      if (value && typeof value === "object" && !(value instanceof Date)) {
        return Object.fromEntries(
          Object.entries(value).map(([key, v]) => [key, poison(v)]),
        );
      }
      return value;
    };
    const poisoned = {
      ...(poison(invoice) as typeof invoice),
      dueDate: invoice.dueDate,
    };
    const html = renderInvoiceHtml(poisoned, FONTS);

    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script");
    expect(html).not.toContain('onerror="');
    expect(html.match(/<\/style>/g)).toHaveLength(1);
    // Same markup as the clean render: no tag was added or closed by the data.
    const tags = (text: string) => text.match(/<\/?[a-z][a-z0-9]*/g) ?? [];
    expect(tags(html)).toEqual(tags(out));
    expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  });

  it("is self-contained: no script, no URL other than the embedded fonts", () => {
    expect(out).not.toMatch(/<script|<link|<img|https?:|\bhref=|\bsrc=/);
    expect(out.match(/url\(/g)).toHaveLength(2);
    expect(out).toContain('url("data:font/woff2;base64,TEFUSU4=")');
    expect(out).toContain('url("data:font/woff2;base64,RVhU")');
  });

  it("carries the print rules: A4, repeated table header, unsplit rows, page X of Y", () => {
    expect(out).toContain("size: A4;");
    expect(out).toContain(".lines thead { display: table-header-group; }");
    expect(out).toContain(".lines tr { break-inside: avoid; }");
    expect(out).toContain(
      '@bottom-right { content: "Strana " counter(page) " od " counter(pages);',
    );
    expect(out.match(/<thead>/g)).toHaveLength(
      contentOf(invoice).sections.length + 1,
    );
  });

  it("refuses a snapshot that does not have the shape checkout writes", () => {
    expect(() =>
      renderInvoiceHtml({ ...invoice, contentSnapshot: {} }, FONTS),
    ).toThrow();
    expect(() =>
      renderInvoiceHtml({ ...invoice, issuerSnapshot: null }, FONTS),
    ).toThrow();
  });
});

describe("loadInvoiceFonts", () => {
  it("gives both font files as base64 woff2", async () => {
    const fonts = await loadInvoiceFonts();
    for (const base64 of [fonts.latin, fonts.latinExt]) {
      expect(
        Buffer.from(base64, "base64").subarray(0, 4).toString("latin1"),
      ).toBe("wOF2");
    }
    expect(fonts.latin).not.toBe(fonts.latinExt);
  });
});
