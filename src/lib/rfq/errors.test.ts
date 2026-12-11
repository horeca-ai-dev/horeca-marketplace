import { describe, expect, it } from "vitest";
import messages from "../../../messages/sr-Latn-ME.json";
import type { HandledFailure } from "@/lib/actions/classify";
import { rfqFailure } from "./errors";

const conflict = (reason: HandledFailure & { code: "CONFLICT" }) => reason;

/** A dotted catalogue key → its text, or undefined. */
function text(key: string): unknown {
  return key
    .split(".")
    .reduce<unknown>(
      (node, part) =>
        node && typeof node === "object"
          ? (node as Record<string, unknown>)[part]
          : undefined,
      messages,
    );
}

describe("rfqFailure", () => {
  it.each([
    "RFQ_CLOSED",
    "RFQ_QUOTES_DUE_PASSED",
    "RFQ_QUOTE_ALREADY_SUBMITTED",
    "RFQ_QUOTE_NOT_OPEN",
    "RFQ_QUOTE_EXPIRED",
    "AGREEMENT_STATE_INVALID",
    "DELIVERY_LOCATION_ARCHIVED",
    "SAME_COMPANY",
  ] as const)("shows the own text of %s and reads the page again", (reason) => {
    const failure = rfqFailure(conflict({ code: "CONFLICT", reason }));
    expect(failure).toEqual({
      key: `errors.conflict.reason.${reason}`,
      fields: {},
      stale: true,
    });
    expect(text(failure.key)).toEqual(expect.any(String));
  });

  it("gives a suspended supplier a sentence about quotes, not about its catalogue", () => {
    expect(
      rfqFailure({ code: "CONFLICT", reason: "SUPPLIER_SUSPENDED" }),
    ).toEqual({ key: "rfq.errors.suspended", fields: {}, stale: true });
  });

  it("falls back to the shared message for a reason these screens do not know", () => {
    for (const reason of [undefined, "SKU_TAKEN"] as const) {
      expect(rfqFailure({ code: "CONFLICT", reason })).toEqual({
        key: "errors.conflict.message",
        fields: {},
        stale: true,
      });
    }
  });

  it("puts the domain's field errors on their fields", () => {
    expect(
      rfqFailure({
        code: "VALIDATION",
        source: "domain",
        fieldErrors: {
          quotesDueOn: ["The last day for quotes must be between …"],
          supplierOrgIds: ["A named supplier does not exist …"],
          vatRateBps: ["Not one of the platform's VAT rates."],
          validUntil: ["The quote must be valid until …"],
        },
      }),
    ).toEqual({
      key: "rfq.errors.invalid",
      stale: false,
      fields: {
        quotesDueOn: "rfq.form.errors.quotesDueOn.range",
        supplierOrgIds: "rfq.form.errors.suppliers.unavailable",
        vatRateBps: "rfq.quote.errors.vat.invalid",
        validUntil: "rfq.quote.errors.validUntil.range",
      },
    });
  });

  it("names no field for a schema failure: the form checked those itself", () => {
    expect(
      rfqFailure({
        code: "VALIDATION",
        source: "schema",
        fieldErrors: { validUntil: ["Invalid ISO date"] },
      }),
    ).toEqual({ key: "rfq.errors.invalid", fields: {}, stale: false });
  });

  it("maps the plain codes", () => {
    expect(rfqFailure({ code: "NOT_FOUND" })).toEqual({
      key: "rfq.errors.notFound",
      fields: {},
      stale: true,
    });
    expect(rfqFailure({ code: "FORBIDDEN" }).key).toBe("rfq.errors.forbidden");
    expect(rfqFailure({ code: "NETWORK" }).key).toBe("rfq.errors.generic");
    expect(rfqFailure({ code: "INTERNAL" })).toEqual({
      key: "rfq.errors.generic",
      fields: {},
      stale: false,
    });
  });

  it("only uses keys the catalogue has", () => {
    const failures: HandledFailure[] = [
      { code: "NOT_FOUND" },
      { code: "FORBIDDEN" },
      { code: "NETWORK" },
      { code: "CONFLICT", reason: undefined },
      { code: "CONFLICT", reason: "SUPPLIER_SUSPENDED" },
      {
        code: "VALIDATION",
        source: "domain",
        fieldErrors: {
          quotesDueOn: [""],
          supplierOrgIds: [""],
          vatRateBps: [""],
          validUntil: [""],
        },
      },
    ];
    for (const failure of failures) {
      const mapped = rfqFailure(failure);
      for (const key of [mapped.key, ...Object.values(mapped.fields)]) {
        expect(text(key), key).toEqual(expect.any(String));
      }
    }
  });
});
