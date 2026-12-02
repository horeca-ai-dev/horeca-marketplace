import { describe, expect, it } from "vitest";
import type { OrderSubOrder, SubOrderListItem } from "@/lib/schemas/order";
import { sumAmounts } from "@/server/domain/money";
import {
  nextStepOf,
  orderPaymentBadgeOf,
  paymentBadgeOf,
  summaryRowsOf,
} from "./confirmation";
import {
  SAMPLE_ORDER,
  SAMPLE_SUB_ORDERS,
} from "./testing/order-detail-fixture";

const { DIRECT, PLATFORM, CANCELLED } = SAMPLE_SUB_ORDERS;

describe("the sample order", () => {
  // The page never adds amounts; the sample must still look like what checkout stores, or the preview would lie.
  it("has sub-orders that are the sums of their lines and an order that is the sum of its sub-orders", () => {
    for (const subOrder of SAMPLE_ORDER.subOrders) {
      expect(sumAmounts(subOrder.lines)).toEqual({
        netCents: subOrder.netCents,
        vatCents: subOrder.vatCents,
        grossCents: subOrder.grossCents,
      });
    }
    expect(sumAmounts(SAMPLE_ORDER.subOrders)).toEqual({
      netCents: SAMPLE_ORDER.netCents,
      vatCents: SAMPLE_ORDER.vatCents,
      grossCents: SAMPLE_ORDER.grossCents,
    });
    const grossOf = (mode: OrderSubOrder["mode"]) =>
      sumAmounts(SAMPLE_ORDER.subOrders.filter((s) => s.mode === mode))
        .grossCents;
    expect(SAMPLE_ORDER.platformGrossCents).toBe(grossOf("platform"));
    expect(SAMPLE_ORDER.directGrossCents).toBe(grossOf("direct"));
  });
});

describe("nextStepOf", () => {
  it("follows the mode while the sub-order is open", () => {
    expect(nextStepOf(DIRECT)).toEqual({ kind: "direct" });
    expect(nextStepOf(PLATFORM)).toEqual({ kind: "platform" });
    expect(nextStepOf({ ...DIRECT, status: "shipped" })).toEqual({
      kind: "direct",
    });
  });

  it("gives the reason instead of a next step once cancelled, whatever the mode", () => {
    expect(nextStepOf(CANCELLED)).toEqual({
      kind: "cancelled",
      reason: "Dobavljač trenutno nema robu na stanju.",
    });
    expect(
      nextStepOf({ ...DIRECT, status: "cancelled", cancelReason: null }),
    ).toEqual({ kind: "cancelled", reason: null });
  });
});

describe("paymentBadgeOf", () => {
  it("shows nothing on a direct sub-order", () => {
    expect(paymentBadgeOf(DIRECT)).toBeNull();
    // Even if a payment status ever arrived for one: direct is paid outside the platform.
    expect(paymentBadgeOf({ ...DIRECT, paymentStatus: "unpaid" })).toBeNull();
  });

  it("shows the order's payment status on an open platform sub-order", () => {
    expect(paymentBadgeOf(PLATFORM)).toBe("unpaid");
    expect(paymentBadgeOf({ ...PLATFORM, paymentStatus: "paid" })).toBe("paid");
    expect(
      paymentBadgeOf({ ...PLATFORM, paymentStatus: "not_applicable" }),
    ).toBeNull();
  });

  it("on a cancelled platform sub-order shows only a refund in progress", () => {
    expect(paymentBadgeOf(CANCELLED)).toBeNull();
    expect(paymentBadgeOf({ ...CANCELLED, paymentStatus: "paid" })).toBeNull();
    expect(paymentBadgeOf({ ...CANCELLED, paymentStatus: "refund_due" })).toBe(
      "refund_due",
    );
  });
});

describe("summaryRowsOf", () => {
  it("splits a mixed order into card and supplier invoices, as placed", () => {
    expect(summaryRowsOf(SAMPLE_ORDER)).toEqual([
      { key: "net", cents: 6099 },
      { key: "vat", cents: 1141 },
      // -3 is cancelled and still counted: the split is what was placed.
      { key: "card", cents: 3751 },
      { key: "direct", cents: 3489 },
      { key: "gross", cents: 7240 },
    ]);
  });

  it("leaves out a part the order does not have", () => {
    const directOnly = { ...SAMPLE_ORDER, platformGrossCents: 0 };
    expect(summaryRowsOf(directOnly).map((r) => r.key)).toEqual([
      "net",
      "vat",
      "direct",
      "gross",
    ]);
    const cardOnly = { ...SAMPLE_ORDER, directGrossCents: 0 };
    expect(summaryRowsOf(cardOnly).map((r) => r.key)).toEqual([
      "net",
      "vat",
      "card",
      "gross",
    ]);
  });
});

describe("paymentBadgeOf on a supplier's sub-order row", () => {
  // The supplier's list and panel (D10-A1) pass a SubOrderListItem: the same three fields decide.
  const row: SubOrderListItem = {
    id: "00000000-0000-4000-8000-000000000001",
    number: "ORD-2026-000001-1",
    createdAt: "2026-12-02T10:00:00.000Z",
    buyerName: "Hotel Primjer d.o.o.",
    supplierName: "Dobavljač A d.o.o.",
    mode: "platform",
    status: "confirmed",
    paymentStatus: "paid",
    supplierSubmission: "accepted",
    grossCents: 1210,
  };

  it("follows the same rules as the buyer's order", () => {
    expect(paymentBadgeOf(row)).toBe("paid");
    expect(
      paymentBadgeOf({ ...row, mode: "direct", paymentStatus: null }),
    ).toBeNull();
    expect(paymentBadgeOf({ ...row, status: "cancelled" })).toBeNull();
  });
});

describe("orderPaymentBadgeOf", () => {
  it("hides the status when nothing is due to the platform", () => {
    expect(
      orderPaymentBadgeOf({
        status: "in_progress",
        paymentStatus: "not_applicable",
      }),
    ).toBeNull();
  });

  it("shows the platform part's payment status on an open or completed order", () => {
    expect(
      orderPaymentBadgeOf({ status: "in_progress", paymentStatus: "unpaid" }),
    ).toBe("unpaid");
    expect(
      orderPaymentBadgeOf({ status: "completed", paymentStatus: "paid" }),
    ).toBe("paid");
    expect(
      orderPaymentBadgeOf({
        status: "in_progress",
        paymentStatus: "refund_due",
      }),
    ).toBe("refund_due");
  });

  it("on a cancelled order shows only a refund in progress", () => {
    expect(
      orderPaymentBadgeOf({ status: "cancelled", paymentStatus: "unpaid" }),
    ).toBeNull();
    expect(
      orderPaymentBadgeOf({ status: "cancelled", paymentStatus: "paid" }),
    ).toBeNull();
    expect(
      orderPaymentBadgeOf({ status: "cancelled", paymentStatus: "refund_due" }),
    ).toBe("refund_due");
  });
});
