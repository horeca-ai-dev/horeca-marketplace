import { describe, expect, it } from "vitest";
import {
  ORDER_PAYMENT_STATUSES,
  ORDER_STATUSES,
  type OrderDetail,
} from "@/lib/schemas/order";
import { paymentReturnOf } from "./payment-return";

type Order = Pick<OrderDetail, "status" | "paymentStatus">;
const unpaid: Order = { status: "in_progress", paymentStatus: "unpaid" };
const HINTS = ["succeeded", "declined", "requires_card", "", undefined];

describe("paymentReturnOf", () => {
  it("an unpaid order: the gateway's hint only chooses the text", () => {
    expect(paymentReturnOf(unpaid, "succeeded")).toBe("confirming");
    expect(paymentReturnOf(unpaid, "declined")).toBe("declined");
    for (const hint of ["requires_card", "paid", "", undefined, ["succeeded"]])
      expect(paymentReturnOf(unpaid, hint)).toBe("unpaid");
  });

  it("the hint never makes an order look paid, and a paid order ignores it", () => {
    for (const status of ORDER_STATUSES)
      for (const paymentStatus of ORDER_PAYMENT_STATUSES)
        for (const hint of HINTS) {
          const kind = paymentReturnOf({ status, paymentStatus }, hint);
          expect(kind === "paid").toBe(paymentStatus === "paid");
        }
  });

  it("a refund in progress, no platform part and a cancelled order say so whatever the hint is", () => {
    for (const hint of HINTS) {
      expect(
        paymentReturnOf(
          { status: "in_progress", paymentStatus: "refund_due" },
          hint,
        ),
      ).toBe("refund_due");
      expect(
        paymentReturnOf(
          { status: "in_progress", paymentStatus: "not_applicable" },
          hint,
        ),
      ).toBe("nothing_due");
      expect(
        paymentReturnOf({ status: "cancelled", paymentStatus: "unpaid" }, hint),
      ).toBe("nothing_due");
    }
  });
});
