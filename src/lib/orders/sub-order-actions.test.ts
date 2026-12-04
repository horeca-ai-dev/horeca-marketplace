import { describe, expect, it } from "vitest";
import {
  ORDER_PAYMENT_STATUSES,
  SUB_ORDER_STATUSES,
} from "@/lib/schemas/order";
import { PURCHASE_MODES } from "@/lib/schemas/checkout";
import {
  machineStateOf,
  mapTransitionActionError,
  subOrderButtonsOf,
} from "./sub-order-actions";
import {
  availableSubOrderTransitions,
  type SubOrderMachineState,
  type SubOrderSide,
} from "./sub-order-machine";

const SIDES: SubOrderSide[] = ["buyer", "supplier", "platform"];

const state = (over: Partial<SubOrderMachineState>): SubOrderMachineState => ({
  status: "pending",
  mode: "direct",
  orderPaymentStatus: "not_applicable",
  ...over,
});

describe("machineStateOf", () => {
  it("a direct sub-order (no payment to show) has nothing to pay", () => {
    expect(
      machineStateOf({
        status: "confirmed",
        mode: "direct",
        paymentStatus: null,
      }),
    ).toEqual({
      status: "confirmed",
      mode: "direct",
      orderPaymentStatus: "not_applicable",
    });
  });

  it("a platform sub-order keeps its order's payment status", () => {
    expect(
      machineStateOf({
        status: "confirmed",
        mode: "platform",
        paymentStatus: "unpaid",
      }).orderPaymentStatus,
    ).toBe("unpaid");
  });
});

describe("subOrderButtonsOf", () => {
  it("the working buttons are exactly the machine's available transitions, for every state and side", () => {
    for (const status of SUB_ORDER_STATUSES) {
      for (const mode of PURCHASE_MODES) {
        for (const orderPaymentStatus of ORDER_PAYMENT_STATUSES) {
          for (const side of SIDES) {
            const s = { status, mode, orderPaymentStatus };
            const working = subOrderButtonsOf(s, side)
              .filter((button) => button.blockedBy === null)
              .map((button) => button.event);
            expect(working, JSON.stringify({ s, side })).toEqual(
              availableSubOrderTransitions(s, side),
            );
          }
        }
      }
    }
  });

  it("supplier, direct: confirm → ship → deliver, with cancel while pending or confirmed", () => {
    const events = (status: SubOrderMachineState["status"]) =>
      subOrderButtonsOf(state({ status }), "supplier");
    expect(events("pending")).toEqual([
      { event: "confirm", blockedBy: null },
      { event: "cancel", blockedBy: null },
    ]);
    expect(events("confirmed")).toEqual([
      { event: "ship", blockedBy: null },
      { event: "cancel", blockedBy: null },
    ]);
    expect(events("shipped")).toEqual([{ event: "deliver", blockedBy: null }]);
    expect(events("delivered")).toEqual([]);
    expect(events("cancelled")).toEqual([]);
  });

  it("supplier, unpaid card sub-order: Ship is shown but blocked, with the reason", () => {
    expect(
      subOrderButtonsOf(
        state({
          status: "confirmed",
          mode: "platform",
          orderPaymentStatus: "unpaid",
        }),
        "supplier",
      ),
    ).toEqual([
      { event: "ship", blockedBy: "SUB_ORDER_NOT_PAID" },
      { event: "cancel", blockedBy: null },
    ]);
  });

  it("supplier, paid card sub-order: Ship works", () => {
    expect(
      subOrderButtonsOf(
        state({
          status: "confirmed",
          mode: "platform",
          orderPaymentStatus: "paid",
        }),
        "supplier",
      )[0],
    ).toEqual({ event: "ship", blockedBy: null });
  });

  it("the buyer cancels only while pending; the platform while pending or confirmed; neither gets another button", () => {
    const cancel = [{ event: "cancel", blockedBy: null }];
    expect(subOrderButtonsOf(state({}), "buyer")).toEqual(cancel);
    expect(subOrderButtonsOf(state({ status: "confirmed" }), "buyer")).toEqual(
      [],
    );
    expect(subOrderButtonsOf(state({}), "platform")).toEqual(cancel);
    expect(
      subOrderButtonsOf(state({ status: "confirmed" }), "platform"),
    ).toEqual(cancel);
    expect(subOrderButtonsOf(state({ status: "shipped" }), "platform")).toEqual(
      [],
    );
    // An unpaid card sub-order shows no blocked Ship to a side that can never ship.
    const unpaid = state({
      status: "confirmed",
      mode: "platform",
      orderPaymentStatus: "unpaid",
    });
    expect(subOrderButtonsOf(unpaid, "buyer")).toEqual([]);
    expect(subOrderButtonsOf(unpaid, "platform")).toEqual(cancel);
  });
});

describe("mapTransitionActionError", () => {
  const failed = (key: string, stale = false) => ({
    kind: "failed",
    key,
    stale,
  });
  const conflict = (reason?: string) =>
    mapTransitionActionError({ serverError: { code: "CONFLICT", reason } });

  it("a failed request (no result) and an unknown error are the generic message", () => {
    for (const result of [
      undefined,
      {},
      { serverError: { code: "INTERNAL" } },
    ]) {
      expect(mapTransitionActionError(result)).toEqual(
        failed("subOrderActions.errors.generic"),
      );
    }
  });

  it("invalid input (Zod or the domain) is the reason's message, not stale", () => {
    for (const result of [
      { validationErrors: { fieldErrors: { reason: ["x"] } } },
      { serverError: { code: "VALIDATION" } },
    ]) {
      expect(mapTransitionActionError(result)).toEqual(
        failed("subOrderActions.errors.invalid"),
      );
    }
  });

  it("an unauthenticated user goes to the login page", () => {
    expect(
      mapTransitionActionError({ serverError: { code: "UNAUTHENTICATED" } }),
    ).toEqual({ kind: "unauthenticated" });
  });

  it("NOT_FOUND is stale; FORBIDDEN is not", () => {
    expect(
      mapTransitionActionError({ serverError: { code: "NOT_FOUND" } }),
    ).toEqual(failed("subOrderActions.errors.notFound", true));
    expect(
      mapTransitionActionError({ serverError: { code: "FORBIDDEN" } }),
    ).toEqual(failed("errors.forbidden.message"));
  });

  it("a status that changed meanwhile, or an unpaid ship, shows its text and the page is read again", () => {
    expect(conflict("SUB_ORDER_STATUS_INVALID")).toEqual(
      failed("errors.conflict.reason.SUB_ORDER_STATUS_INVALID", true),
    );
    expect(conflict("SUB_ORDER_NOT_PAID")).toEqual(
      failed("errors.conflict.reason.SUB_ORDER_NOT_PAID", true),
    );
  });

  it("an open card payment shows its text and nothing is stale", () => {
    expect(conflict("PAYMENT_PENDING")).toEqual(
      failed("errors.conflict.reason.PAYMENT_PENDING"),
    );
  });

  it("a conflict without a reason (a paid card part), or with an unknown one, is the shared message, stale", () => {
    for (const reason of [undefined, "SOMETHING_NEW", "toString"]) {
      expect(conflict(reason)).toEqual(failed("errors.conflict.message", true));
    }
  });
});
