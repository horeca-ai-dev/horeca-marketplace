/**
 * The checks `transitionSubOrder` makes BEFORE touching the database (input, policy). The changes themselves are
 * tested against a real database in tests/integration/sub-order-transitions.test.ts.
 */
import { describe, expect, it } from "vitest";
import type { Tx } from "@/server/db/tx";
import { NotFound, Validation } from "./errors";
import { transitionSubOrder } from "./sub-order-transitions";
import { ACTORS } from "./testing/authz-harness";

const { buyerOwner, buyerMember, platform, supplierMember } = ACTORS;
// Never reached: every case below is refused before the first query.
const tx = {} as Tx;
const subOrderId = "11111111-1111-4111-8111-111111111111";

describe("transitionSubOrder: refused before the database", () => {
  it("confirm / ship / deliver are the supplier's: a buyer or the platform gets NotFound (another area)", async () => {
    for (const actor of [buyerOwner, buyerMember, platform])
      for (const event of ["confirm", "ship", "deliver"] as const)
        await expect(
          transitionSubOrder(tx, actor, { subOrderId, event }),
        ).rejects.toBeInstanceOf(NotFound);
  });

  it("a cancellation needs a reason; the other changes take none; a malformed id or an extra key is invalid", async () => {
    const invalid = [
      { subOrderId, event: "cancel" },
      { subOrderId, event: "cancel", reason: "   " },
      { subOrderId, event: "cancel", reason: "x".repeat(501) },
      { subOrderId, event: "confirm", reason: "why not" },
      { subOrderId, event: "lose" },
      { subOrderId: "nope", event: "confirm" },
      { subOrderId, event: "confirm", supplierOrgId: "org-x" },
    ];
    for (const input of invalid)
      await expect(
        transitionSubOrder(tx, supplierMember, input as never),
      ).rejects.toBeInstanceOf(Validation);
  });
});
