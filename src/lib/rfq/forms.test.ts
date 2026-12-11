import { describe, expect, it } from "vitest";
import {
  RFQ_MAX_SUPPLIERS,
  toggleSupplier,
  validateQuoteForm,
  validateRfqForm,
  type QuoteFormValues,
  type RfqFormValues,
} from "./forms";

const RFQ_ID = "00000000-0000-4000-8000-000000000001";
const LOCATION_ID = "00000000-0000-4000-8000-000000000002";
const WINDOW = { today: "2026-12-11", last: "2027-02-09" };
const VAT_RATES = [2100, 1500, 700, 0];

const rfq = (over: Partial<RfqFormValues> = {}): RfqFormValues => ({
  title: "Salvete 33 × 33 cm",
  description: "",
  quantity: "500",
  unit: "pack",
  quotesDueOn: "2026-12-20",
  deliveryLocationId: LOCATION_ID,
  supplierOrgIds: ["supplier-a"],
  ...over,
});

const quote = (over: Partial<QuoteFormValues> = {}): QuoteFormValues => ({
  price: "12,50",
  vatRateBps: "2100",
  leadTimeDays: "3",
  validUntil: "2026-12-31",
  note: "",
  ...over,
});

describe("toggleSupplier", () => {
  it("adds and removes", () => {
    expect(toggleSupplier([], "a")).toEqual(["a"]);
    expect(toggleSupplier(["a", "b"], "a")).toEqual(["b"]);
  });

  it("does not add past the limit, but still removes at it", () => {
    const full = Array.from({ length: RFQ_MAX_SUPPLIERS }, (_, i) => `s${i}`);
    expect(toggleSupplier(full, "one-more")).toEqual(full);
    expect(toggleSupplier(full, "s0")).toHaveLength(RFQ_MAX_SUPPLIERS - 1);
  });
});

describe("validateRfqForm", () => {
  it("turns a filled form into the action's input", () => {
    expect(
      validateRfqForm(
        rfq({ title: "  Salvete  ", description: " bijele " }),
        WINDOW,
      ),
    ).toEqual({
      ok: true,
      input: {
        title: "Salvete",
        description: "bijele",
        quantity: 500,
        unit: "pack",
        quotesDueOn: "2026-12-20",
        deliveryLocationId: LOCATION_ID,
        supplierOrgIds: ["supplier-a"],
      },
    });
  });

  it("leaves an empty description out", () => {
    const result = validateRfqForm(rfq({ description: "   " }), WINDOW);
    expect(result.ok && "description" in result.input).toBe(false);
  });

  it("names every missing field at once", () => {
    expect(
      validateRfqForm(
        rfq({
          title: " ",
          quantity: "",
          quotesDueOn: "",
          deliveryLocationId: "",
          supplierOrgIds: [],
        }),
        WINDOW,
      ),
    ).toEqual({
      ok: false,
      errors: {
        title: "rfq.form.errors.title.required",
        quantity: "rfq.form.errors.quantity.invalid",
        quotesDueOn: "rfq.form.errors.quotesDueOn.required",
        deliveryLocationId: "rfq.form.errors.location.required",
        supplierOrgIds: "rfq.form.errors.suppliers.required",
      },
    });
  });

  it.each(["0", "-1", "1,5", "1.5", "100001", "abc", "1e3"])(
    "refuses the quantity %s",
    (quantity) => {
      expect(validateRfqForm(rfq({ quantity }), WINDOW)).toEqual({
        ok: false,
        errors: { quantity: "rfq.form.errors.quantity.invalid" },
      });
    },
  );

  it("accepts the largest quantity", () => {
    expect(validateRfqForm(rfq({ quantity: "100000" }), WINDOW).ok).toBe(true);
  });

  it("accepts both ends of the date window and nothing outside it", () => {
    const due = (quotesDueOn: string) =>
      validateRfqForm(rfq({ quotesDueOn }), WINDOW);
    expect(due(WINDOW.today).ok).toBe(true);
    expect(due(WINDOW.last).ok).toBe(true);
    for (const outside of ["2026-12-10", "2027-02-10", "20.12.2026"]) {
      expect(due(outside)).toEqual({
        ok: false,
        errors: { quotesDueOn: "rfq.form.errors.quotesDueOn.range" },
      });
    }
  });

  it("refuses a title or a description that is too long", () => {
    expect(
      validateRfqForm(
        rfq({ title: "a".repeat(121), description: "b".repeat(2001) }),
        WINDOW,
      ),
    ).toEqual({
      ok: false,
      errors: {
        title: "rfq.form.errors.title.tooLong",
        description: "rfq.form.errors.description.tooLong",
      },
    });
  });

  it("lets the server's schema refuse what the fields cannot say (a malformed location id)", () => {
    expect(
      validateRfqForm(rfq({ deliveryLocationId: "not-a-uuid" }), WINDOW),
    ).toEqual({
      ok: false,
      errors: { supplierOrgIds: "rfq.form.errors.suppliers.unavailable" },
    });
  });
});

describe("validateQuoteForm", () => {
  const validate = (over: Partial<QuoteFormValues> = {}) =>
    validateQuoteForm(RFQ_ID, quote(over), WINDOW, VAT_RATES);

  it("turns a filled form into the action's input, money as integer cents", () => {
    expect(validate({ price: "1.234,5", note: " paleta " })).toEqual({
      ok: true,
      input: {
        rfqId: RFQ_ID,
        unitPriceCents: 123_450,
        vatRateBps: 2100,
        leadTimeDays: 3,
        validUntil: "2026-12-31",
        note: "paleta",
      },
    });
  });

  it("leaves an empty note out and accepts 0 % and 0 days", () => {
    const result = validate({ vatRateBps: "0", leadTimeDays: "0" });
    expect(result).toMatchObject({
      ok: true,
      input: { vatRateBps: 0, leadTimeDays: 0 },
    });
    expect(result.ok && "note" in result.input).toBe(false);
  });

  it("names every missing field at once", () => {
    expect(
      validate({ price: "", vatRateBps: "", leadTimeDays: "", validUntil: "" }),
    ).toEqual({
      ok: false,
      errors: {
        price: "products.form.errors.price.required",
        vatRateBps: "rfq.quote.errors.vat.required",
        leadTimeDays: "rfq.quote.errors.leadTime.invalid",
        validUntil: "rfq.quote.errors.validUntil.required",
      },
    });
  });

  it("never reads a dot as a decimal point", () => {
    expect(validate({ price: "12.50" })).toEqual({
      ok: false,
      errors: { price: "products.form.errors.price.invalid" },
    });
  });

  it("refuses a price outside the schema's range", () => {
    for (const price of ["0", "0,00", "1.000.000,01"]) {
      expect(validate({ price })).toEqual({
        ok: false,
        errors: { price: "products.form.errors.price.range" },
      });
    }
    expect(validate({ price: "1.000.000,00" }).ok).toBe(true);
  });

  it("refuses a VAT rate the platform does not have", () => {
    expect(validate({ vatRateBps: "1900" })).toEqual({
      ok: false,
      errors: { vatRateBps: "rfq.quote.errors.vat.invalid" },
    });
  });

  it.each(["366", "-1", "2,5", "tri"])(
    "refuses the lead time %s",
    (leadTimeDays) => {
      expect(validate({ leadTimeDays })).toEqual({
        ok: false,
        errors: { leadTimeDays: "rfq.quote.errors.leadTime.invalid" },
      });
    },
  );

  it("accepts both ends of the date window and nothing outside it", () => {
    expect(validate({ validUntil: WINDOW.today }).ok).toBe(true);
    expect(validate({ validUntil: WINDOW.last }).ok).toBe(true);
    for (const validUntil of ["2026-12-10", "2027-02-10"]) {
      expect(validate({ validUntil })).toEqual({
        ok: false,
        errors: { validUntil: "rfq.quote.errors.validUntil.range" },
      });
    }
  });

  it("refuses a note that is too long", () => {
    expect(validate({ note: "n".repeat(1001) })).toEqual({
      ok: false,
      errors: { note: "rfq.quote.errors.note.tooLong" },
    });
  });
});
