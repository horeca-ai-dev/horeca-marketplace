import { describe, expect, it } from "vitest";
import { PAYMENT_STATUSES } from "@/lib/schemas/payment";
import { paymentAttemptBadgesOf } from "./payment-attempts";

describe("paymentAttemptBadgesOf", () => {
  it("every status shows only its own badge when nothing was refunded", () => {
    for (const status of PAYMENT_STATUSES) {
      expect(paymentAttemptBadgesOf({ status, refundedCents: 0 })).toEqual([
        { status },
      ]);
    }
  });

  it("a refunded attempt shows „Plaćeno“ and the refunded amount", () => {
    expect(
      paymentAttemptBadgesOf({ status: "succeeded", refundedCents: 500 }),
    ).toEqual([
      { status: "succeeded" },
      { status: "refunded", amountCents: 500 },
    ]);
  });
});
