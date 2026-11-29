import { describe, expect, it } from "vitest";
import {
  AGREEMENT_STATUSES,
  acceptAgreementSchema,
  endAgreementSchema,
  listAgreementsSchema,
  rejectAgreementSchema,
  requestAgreementSchema,
} from "./agreement";
import {
  addCartItemSchema,
  removeCartItemSchema,
  updateCartItemSchema,
} from "./cart";
import { agreementStatus } from "@/server/db/schema";

const ID = "22222222-2222-4222-8222-222222222222";

describe("cart schemas", () => {
  it.each([
    ["add", addCartItemSchema],
    ["update", updateCartItemSchema],
  ])(
    "%s: needs a product id and a whole quantity of at least 1",
    (_n, schema) => {
      expect(schema.safeParse({ productId: ID, quantity: 6 }).success).toBe(
        true,
      );
      expect(schema.safeParse({ productId: ID, quantity: 0 }).success).toBe(
        false,
      );
      expect(schema.safeParse({ productId: ID, quantity: -2 }).success).toBe(
        false,
      );
      expect(schema.safeParse({ productId: ID, quantity: 1.5 }).success).toBe(
        false,
      );
      expect(
        schema.safeParse({ productId: ID, quantity: 100_001 }).success,
      ).toBe(false);
      expect(schema.safeParse({ productId: "x", quantity: 1 }).success).toBe(
        false,
      );
      expect(schema.safeParse({ productId: ID }).success).toBe(false);
    },
  );

  it("refuses keys it does not know (a request cannot name the price or the cart)", () => {
    expect(
      addCartItemSchema.safeParse({
        productId: ID,
        quantity: 1,
        unitPriceCents: 1,
      }).success,
    ).toBe(false);
    expect(
      removeCartItemSchema.safeParse({ productId: ID, cartId: ID }).success,
    ).toBe(false);
  });

  it("remove needs only a product id", () => {
    expect(removeCartItemSchema.safeParse({ productId: ID }).success).toBe(
      true,
    );
    expect(removeCartItemSchema.safeParse({}).success).toBe(false);
  });
});

describe("agreement schemas", () => {
  it("statuses match the database enum", () => {
    expect([...AGREEMENT_STATUSES]).toEqual(agreementStatus.enumValues);
  });

  it("request: a supplier id, an optional note that is trimmed and may be empty", () => {
    expect(
      requestAgreementSchema.parse({ supplierOrgId: "org-1", buyerNote: "  " }),
    ).toEqual({ supplierOrgId: "org-1", buyerNote: null });
    expect(
      requestAgreementSchema.parse({
        supplierOrgId: "org-1",
        buyerNote: " hi ",
      }).buyerNote,
    ).toBe("hi");
    expect(requestAgreementSchema.safeParse({}).success).toBe(false);
    expect(
      requestAgreementSchema.safeParse({
        supplierOrgId: "org-1",
        buyerNote: "a".repeat(501),
      }).success,
    ).toBe(false);
  });

  it("accept: payment term 0–365 whole days, or none", () => {
    const ok = (paymentTermDays: unknown) =>
      acceptAgreementSchema.safeParse({ agreementId: ID, paymentTermDays })
        .success;
    expect(ok(30)).toBe(true);
    expect(ok(0)).toBe(true);
    expect(ok(null)).toBe(true);
    expect(ok(-1)).toBe(false);
    expect(ok(366)).toBe(false);
    expect(ok(7.5)).toBe(false);
    expect(acceptAgreementSchema.safeParse({ agreementId: "x" }).success).toBe(
      false,
    );
  });

  it("reject and end take an agreement id and nothing else", () => {
    expect(rejectAgreementSchema.safeParse({ agreementId: ID }).success).toBe(
      true,
    );
    expect(
      endAgreementSchema.safeParse({ agreementId: ID, status: "active" })
        .success,
    ).toBe(false);
  });

  it("list: defaults and limits", () => {
    expect(listAgreementsSchema.parse({})).toEqual({ page: 1, pageSize: 25 });
    expect(listAgreementsSchema.safeParse({ pageSize: 101 }).success).toBe(
      false,
    );
    expect(listAgreementsSchema.safeParse({ status: "open" }).success).toBe(
      false,
    );
  });
});
