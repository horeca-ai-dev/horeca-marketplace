/**
 * The sub-order state machine, checked against an independent list of the legal changes: EVERY combination of status,
 * event, side, mode and payment status is tried (5 × 4 × 3 × 2 × 4 = 480), so a change that slipped into the table by
 * mistake fails here as surely as one that is missing.
 */
import { describe, expect, it } from "vitest";
import { PURCHASE_MODES } from "@/lib/schemas/checkout";
import {
  ORDER_PAYMENT_STATUSES,
  SUB_ORDER_STATUSES,
  SUB_ORDER_TRANSITIONS,
} from "@/lib/schemas/order";
import {
  availableSubOrderTransitions,
  nextSubOrderStatus,
  type SubOrderSide,
} from "./sub-order-machine";

const SIDES: SubOrderSide[] = ["buyer", "supplier", "platform"];

/** The legal changes as `from event side → to`, written out by hand (the matrix and 012 §4). */
const LEGAL = new Map<string, string>([
  ["pending confirm supplier", "confirmed"],
  ["confirmed ship supplier", "shipped"],
  ["shipped deliver supplier", "delivered"],
  ["pending cancel buyer", "cancelled"],
  ["pending cancel supplier", "cancelled"],
  ["pending cancel platform", "cancelled"],
  ["confirmed cancel supplier", "cancelled"],
  ["confirmed cancel platform", "cancelled"],
]);

describe("nextSubOrderStatus", () => {
  it("allows exactly the legal changes, and ships a card sub-order only when its order is paid (M2)", () => {
    let tried = 0;
    for (const status of SUB_ORDER_STATUSES)
      for (const event of SUB_ORDER_TRANSITIONS)
        for (const side of SIDES)
          for (const mode of PURCHASE_MODES)
            for (const orderPaymentStatus of ORDER_PAYMENT_STATUSES) {
              tried++;
              const step = nextSubOrderStatus(
                { status, mode, orderPaymentStatus },
                event,
                side,
              );
              const to = LEGAL.get(`${status} ${event} ${side}`);
              const label = `${status} ${event} by ${side}, ${mode}, ${orderPaymentStatus}`;
              if (to === undefined) {
                expect(step, label).toEqual({
                  ok: false,
                  reason: "SUB_ORDER_STATUS_INVALID",
                });
              } else if (
                event === "ship" &&
                mode === "platform" &&
                orderPaymentStatus !== "paid"
              ) {
                expect(step, label).toEqual({
                  ok: false,
                  reason: "SUB_ORDER_NOT_PAID",
                });
              } else {
                expect(step, label).toEqual({ ok: true, to });
              }
            }
    expect(tried).toBe(480);
  });

  it("M2: a direct sub-order ships whatever the order's card part says; a card one only when paid", () => {
    const confirmed = { status: "confirmed" as const };
    expect(
      nextSubOrderStatus(
        { ...confirmed, mode: "direct", orderPaymentStatus: "unpaid" },
        "ship",
        "supplier",
      ),
    ).toEqual({ ok: true, to: "shipped" });
    for (const orderPaymentStatus of [
      "unpaid",
      "refund_due",
      "not_applicable",
    ] as const) {
      expect(
        nextSubOrderStatus(
          { ...confirmed, mode: "platform", orderPaymentStatus },
          "ship",
          "supplier",
        ),
      ).toEqual({ ok: false, reason: "SUB_ORDER_NOT_PAID" });
    }
  });
});

describe("availableSubOrderTransitions (the buttons)", () => {
  const unpaidCard = {
    mode: "platform",
    orderPaymentStatus: "unpaid",
  } as const;
  const paidCard = { mode: "platform", orderPaymentStatus: "paid" } as const;

  it("supplier: confirm or cancel a pending one; ship a confirmed one only when it may; deliver a shipped one", () => {
    expect(
      availableSubOrderTransitions(
        { status: "pending", ...unpaidCard },
        "supplier",
      ),
    ).toEqual(["confirm", "cancel"]);
    expect(
      availableSubOrderTransitions(
        { status: "confirmed", ...unpaidCard },
        "supplier",
      ),
    ).toEqual(["cancel"]);
    expect(
      availableSubOrderTransitions(
        { status: "confirmed", ...paidCard },
        "supplier",
      ),
    ).toEqual(["ship", "cancel"]);
    expect(
      availableSubOrderTransitions(
        { status: "shipped", ...paidCard },
        "supplier",
      ),
    ).toEqual(["deliver"]);
  });

  it("buyer: only cancel, only while pending; platform: cancel before shipping; nothing after the end", () => {
    expect(
      availableSubOrderTransitions({ status: "pending", ...paidCard }, "buyer"),
    ).toEqual(["cancel"]);
    expect(
      availableSubOrderTransitions(
        { status: "confirmed", ...paidCard },
        "buyer",
      ),
    ).toEqual([]);
    expect(
      availableSubOrderTransitions(
        { status: "confirmed", ...paidCard },
        "platform",
      ),
    ).toEqual(["cancel"]);
    expect(
      availableSubOrderTransitions(
        { status: "shipped", ...paidCard },
        "platform",
      ),
    ).toEqual([]);
    for (const status of ["delivered", "cancelled"] as const)
      for (const side of SIDES)
        expect(
          availableSubOrderTransitions({ status, ...paidCard }, side),
        ).toEqual([]);
  });
});
