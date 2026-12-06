/**
 * The checks `getOrderPayments` makes BEFORE touching the database (policy, input). What it reads is tested against a
 * real database in tests/integration/order-payments.test.ts.
 */
import { describe, expect, it } from "vitest";
import { CARD_FAILURE_CODES } from "@/lib/schemas/payment";
import { paymentFailureCode } from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import { NotFound } from "./errors";
import { getOrderPayments } from "./payments";
import { ACTORS } from "./testing/authz-harness";

const { buyerMember, supplierOwner, supplierMember } = ACTORS;
// Never reached: every case below is refused before the first query.
const tx = {} as Tx;
const uuid = "00000000-0000-4000-8000-000000000001";

describe("getOrderPayments: refused before the database", () => {
  it("a supplier gets NotFound (a supplier never reads payments)", async () => {
    for (const actor of [supplierOwner, supplierMember]) {
      await expect(
        getOrderPayments(tx, actor, { orderId: uuid }),
      ).rejects.toBeInstanceOf(NotFound);
    }
  });

  it("a malformed id (or extra keys) is NotFound, not a Validation error — the page shows a 404", async () => {
    for (const orderId of ["nope", "ORD-2026-000001", ""]) {
      await expect(
        getOrderPayments(tx, buyerMember, { orderId }),
      ).rejects.toBeInstanceOf(NotFound);
    }
    await expect(
      getOrderPayments(tx, buyerMember, {
        orderId: uuid,
        buyerOrgId: "org-b",
      } as never),
    ).rejects.toBeInstanceOf(NotFound);
  });
});

describe("payments.failure_code (D16-B1)", () => {
  it("the database enum and the contract list the same reasons, in the same order", () => {
    expect(paymentFailureCode.enumValues).toEqual([...CARD_FAILURE_CODES]);
  });
});
