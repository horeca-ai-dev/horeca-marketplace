import { describe, expect, it } from "vitest";
import {
  ORDER_PAYMENT_STATUSES,
  ORDER_STATUSES,
  type OrderDetail,
} from "@/lib/schemas/order";
import {
  CARD_FAILURE_CODES,
  PAYMENT_STATUSES,
  type OrderPaymentAttempt,
} from "@/lib/schemas/payment";
import { failedPaymentReasonOf, paymentReturnOf } from "./payment-return";

type Order = Pick<OrderDetail, "status" | "paymentStatus">;
type Attempt = Pick<OrderPaymentAttempt, "status" | "failureCode">;

const unpaid: Order = { status: "in_progress", paymentStatus: "unpaid" };
const open: Attempt = { status: "pending", failureCode: null };
const failed = (failureCode: Attempt["failureCode"]): Attempt => ({
  status: "failed",
  failureCode,
});
const STATUS_HINTS = [
  "succeeded",
  "declined",
  "processing",
  "requires_card",
  "",
  undefined,
  ["succeeded"],
];
const ATTEMPT_LISTS: Attempt[][] = [
  [],
  [open],
  [failed("timeout")],
  [failed(null), open],
  [open, failed("insufficient_funds")],
];

describe("paymentReturnOf", () => {
  it("an open attempt: the gateway's hint chooses between waiting, confirming, declined and unpaid", () => {
    for (const status of ["created", "pending"] as const) {
      const attempts = [failed("card_declined"), { status, failureCode: null }];
      expect(
        paymentReturnOf(unpaid, attempts, { status: "processing" }),
      ).toEqual({ kind: "processing" });
      expect(
        paymentReturnOf(unpaid, attempts, { status: "succeeded" }),
      ).toEqual({ kind: "confirming" });
      for (const hint of ["requires_card", "paid", "", undefined, ["declined"]])
        expect(paymentReturnOf(unpaid, attempts, { status: hint })).toEqual({
          kind: "unpaid",
        });
    }
  });

  it("an open attempt and a declined hint: the reason is the hint's when it is a known code", () => {
    for (const reason of CARD_FAILURE_CODES)
      expect(
        paymentReturnOf(unpaid, [open], { status: "declined", reason }),
      ).toEqual({ kind: "declined", reason });
    for (const reason of [undefined, "", "stolen_card", ["timeout"]])
      expect(
        paymentReturnOf(unpaid, [open], { status: "declined", reason }),
      ).toEqual({ kind: "declined", reason: "card_declined" });
  });

  it("a failed newest attempt says its own reason, whatever the hint claims", () => {
    for (const code of CARD_FAILURE_CODES)
      for (const status of STATUS_HINTS)
        expect(
          paymentReturnOf(unpaid, [open, failed(code)], {
            status,
            reason: "card_declined",
          }),
        ).toEqual({ kind: "declined", reason: code });
    expect(
      paymentReturnOf(unpaid, [failed(null)], { status: "succeeded" }),
    ).toEqual({ kind: "declined", reason: "card_declined" });
  });

  it("the timeout card: waiting while the attempt is open, the stored reason once the worker has it", () => {
    const hint = { status: "processing" };
    expect(paymentReturnOf(unpaid, [open], hint)).toEqual({
      kind: "processing",
    });
    expect(paymentReturnOf(unpaid, [failed("timeout")], hint)).toEqual({
      kind: "declined",
      reason: "timeout",
    });
    expect(
      paymentReturnOf(
        { status: "in_progress", paymentStatus: "paid" },
        [{ status: "succeeded", failureCode: null }],
        hint,
      ),
    ).toEqual({ kind: "paid" });
  });

  it("nothing waits without an open attempt: no attempt, a cancelled or an expired one is unpaid", () => {
    for (const status of STATUS_HINTS) {
      expect(paymentReturnOf(unpaid, [], { status })).toEqual({
        kind: "unpaid",
      });
      for (const ended of ["cancelled", "expired"] as const)
        expect(
          paymentReturnOf(unpaid, [{ status: ended, failureCode: null }], {
            status,
          }),
        ).toEqual({ kind: "unpaid" });
    }
  });

  it("neither the hint nor an attempt makes an order look paid, and a paid order ignores both", () => {
    for (const status of ORDER_STATUSES)
      for (const paymentStatus of ORDER_PAYMENT_STATUSES)
        for (const attempts of ATTEMPT_LISTS)
          for (const hint of STATUS_HINTS) {
            const { kind } = paymentReturnOf(
              { status, paymentStatus },
              attempts,
              { status: hint },
            );
            expect(kind === "paid").toBe(paymentStatus === "paid");
          }
  });

  it("a refund in progress, no platform part and a cancelled order say so whatever else is known", () => {
    for (const attempts of ATTEMPT_LISTS)
      for (const status of STATUS_HINTS) {
        expect(
          paymentReturnOf(
            { status: "in_progress", paymentStatus: "refund_due" },
            attempts,
            { status },
          ),
        ).toEqual({ kind: "refund_due" });
        expect(
          paymentReturnOf(
            { status: "in_progress", paymentStatus: "not_applicable" },
            attempts,
            { status },
          ),
        ).toEqual({ kind: "nothing_due" });
        expect(
          paymentReturnOf(
            { status: "cancelled", paymentStatus: "unpaid" },
            attempts,
            { status },
          ),
        ).toEqual({ kind: "nothing_due" });
      }
  });
});

describe("failedPaymentReasonOf", () => {
  it("is the newest attempt's reason when that one failed", () => {
    for (const code of CARD_FAILURE_CODES)
      expect(
        failedPaymentReasonOf(unpaid, [failed("card_declined"), failed(code)]),
      ).toBe(code);
    expect(failedPaymentReasonOf(unpaid, [failed(null)])).toBe("card_declined");
  });

  it("is null when the newest attempt did not fail, or there is none", () => {
    expect(failedPaymentReasonOf(unpaid, [])).toBeNull();
    for (const status of PAYMENT_STATUSES.filter((s) => s !== "failed"))
      expect(
        failedPaymentReasonOf(unpaid, [
          failed("timeout"),
          { status, failureCode: null },
        ]),
      ).toBeNull();
  });

  it("is null when nothing is left to pay", () => {
    const attempts = [failed("insufficient_funds")];
    for (const status of ORDER_STATUSES)
      for (const paymentStatus of ORDER_PAYMENT_STATUSES) {
        const payable = paymentStatus === "unpaid" && status !== "cancelled";
        expect(
          failedPaymentReasonOf({ status, paymentStatus }, attempts) !== null,
        ).toBe(payable);
      }
  });
});
