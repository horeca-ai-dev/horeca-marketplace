/**
 * D11-B2a: the checks payOrder makes BEFORE it touches the database or the gateway — the area and the input.
 * The payment itself is tested against Postgres and the mock gateway with D11-B2b.
 */
import { describe, expect, it } from "vitest";
import { payOrderSchema } from "@/lib/schemas/payment";
import { NotFound } from "@/server/domain/errors";
import { ACTORS } from "@/server/domain/testing/authz-harness";
import { payOrder } from "./pay-order";

const { buyerOwner, buyerMember, supplierOwner, supplierMember, platform } =
  ACTORS;
const orderId = "11111111-1111-4111-8111-111111111111";

describe("payOrderSchema", () => {
  it("takes one order id and nothing else", () => {
    expect(payOrderSchema.parse({ orderId })).toEqual({ orderId });
    expect(payOrderSchema.safeParse({}).success).toBe(false);
    expect(payOrderSchema.safeParse({ orderId: "abc" }).success).toBe(false);
    // The amount and the buyer come from the database and the session, never from the client.
    expect(
      payOrderSchema.safeParse({ orderId, amountCents: 100 }).success,
    ).toBe(false);
    expect(payOrderSchema.safeParse({ orderId, buyerOrgId: "x" }).success).toBe(
      false,
    );
  });
});

describe("payOrder: refused before the database", () => {
  it("suppliers and the platform get NotFound (not their area)", async () => {
    for (const actor of [supplierOwner, supplierMember, platform]) {
      await expect(payOrder(actor, { orderId })).rejects.toBeInstanceOf(
        NotFound,
      );
    }
  });

  it("a malformed order id is NotFound for a buyer, owner or member", async () => {
    for (const actor of [buyerOwner, buyerMember]) {
      await expect(
        payOrder(actor, { orderId: "not-a-uuid" }),
      ).rejects.toBeInstanceOf(NotFound);
    }
  });

  it("a valid request from a buyer passes the checks (the stub then stops)", async () => {
    await expect(payOrder(buyerMember, { orderId })).rejects.toThrow(
      /not implemented/,
    );
  });
});
