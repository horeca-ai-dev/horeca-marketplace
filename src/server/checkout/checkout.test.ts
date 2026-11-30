/** D9-B1a: the stubs keep the final signatures and their checks; the real services replace them in D9-B1b. */
import { describe, expect, it } from "vitest";
import { NotFound, Validation } from "@/server/domain/errors";
import { ACTORS } from "@/server/domain/testing/authz-harness";
import { getCheckout, placeOrder } from "./checkout";

const { buyerOwner, buyerMember, supplierOwner, supplierMember, platform } =
  ACTORS;

const input = {
  idempotencyKey: "11111111-1111-4111-8111-111111111111",
  deliveryLocationId: "22222222-2222-4222-8222-222222222222",
  groups: [
    {
      supplierOrgId: "org-alfa",
      mode: "platform" as const,
      lines: [
        {
          productId: "33333333-3333-4333-8333-333333333333",
          quantity: 1,
          unitPriceCents: 100,
        },
      ],
    },
  ],
};

describe("checkout (stubs until D9-B1b)", () => {
  it("only buyers: a supplier or the platform gets NotFound for both", async () => {
    for (const actor of [supplierOwner, supplierMember, platform]) {
      await expect(getCheckout(actor)).rejects.toBeInstanceOf(NotFound);
      await expect(placeOrder(actor, input)).rejects.toBeInstanceOf(NotFound);
    }
  });

  it("the view answers empty for any buyer member", async () => {
    for (const actor of [buyerOwner, buyerMember]) {
      await expect(getCheckout(actor)).resolves.toEqual({
        groups: [],
        netCents: 0,
        vatCents: 0,
        grossCents: 0,
      });
    }
  });

  it("placeOrder validates its input first, then says it is not implemented", async () => {
    await expect(
      placeOrder(buyerMember, { ...input, groups: [] }),
    ).rejects.toBeInstanceOf(Validation);
    await expect(placeOrder(buyerMember, input)).rejects.toThrow(
      /not implemented/,
    );
  });
});
