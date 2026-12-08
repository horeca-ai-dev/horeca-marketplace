/**
 * The buttons of a sub-order and what a failed status change means (D12-A1). Pure, no React.
 *
 * The rules are NOT here: they are the state machine's (`sub-order-machine.ts`, D12-B1). This file only asks it:
 *   - `subOrderButtonsOf` — the buttons are `availableSubOrderTransitions(state, side)`. In addition, an event the
 *     machine refuses for a reason other than "not legal in this status" (today: shipping an unpaid card sub-order,
 *     `SUB_ORDER_NOT_PAID`) is shown DISABLED with that reason next to it, so the supplier sees the step exists and
 *     why it waits (DESIGN.md: a disabled control says why);
 *   - `machineStateOf` — the screens' contracts give `paymentStatus: null` for a direct sub-order (nothing to show);
 *     the machine wants an order payment status and ignores it for direct, so `null` becomes `not_applicable`.
 *
 * `mapTransitionActionError` — catalogue keys only (the server's messages are English):
 *   no answer (network), unknown       → generic
 *   Zod / VALIDATION                   → invalid    (the reason is empty or too long)
 *   NOT_FOUND                          → notFound, stale (gone, or not this side's)
 *   FORBIDDEN                          → the shared "your role may not" message
 *   CONFLICT SUB_ORDER_STATUS_INVALID  → its text, stale (someone changed the status meanwhile)
 *   CONFLICT SUB_ORDER_NOT_PAID        → its text, stale (the page showed an enabled button)
 *   CONFLICT PAYMENT_PENDING           → its text, NOT stale: nothing on the page is wrong, the buyer waits and retries
 *   CONFLICT without a reason          → the shared "it changed meanwhile" message, stale. Today this is also what a
 *                                        PAID card sub-order answers to a cancel (refunds come later, D12-B1 part 3);
 *                                        it gets its own text when the domain gives it a reason
 *   UNAUTHENTICATED                    → the caller sends the user to the login page
 * `stale`: the page shows something that is no longer true — show the text and read the page again.
 */
import type {
  SubOrderPayment,
  SubOrderStatus,
  SubOrderTransition,
} from "@/lib/schemas/order";
import {
  classifyActionResult,
  type ActionResultLike,
  type HandledFailure,
} from "@/lib/actions/classify";
import { SUB_ORDER_TRANSITIONS } from "@/lib/schemas/order";
import type { PurchaseMode } from "@/lib/schemas/checkout";
import {
  availableSubOrderTransitions,
  nextSubOrderStatus,
  type SubOrderMachineState,
  type SubOrderRefusal,
  type SubOrderSide,
} from "./sub-order-machine";

export function machineStateOf(subOrder: {
  status: SubOrderStatus;
  mode: PurchaseMode;
  paymentStatus: SubOrderPayment;
}): SubOrderMachineState {
  return {
    status: subOrder.status,
    mode: subOrder.mode,
    orderPaymentStatus: subOrder.paymentStatus ?? "not_applicable",
  };
}

/** Why a shown button is disabled — never "not legal in this status" (such an event has no button). */
export type SubOrderBlock = Exclude<
  SubOrderRefusal,
  "SUB_ORDER_STATUS_INVALID"
>;

export type SubOrderButton = {
  event: SubOrderTransition;
  /** `null`: the button works. Otherwise it is disabled and this reason is shown next to it. */
  blockedBy: SubOrderBlock | null;
};

/** The buttons of a sub-order for `side`, in the order of `SUB_ORDER_TRANSITIONS`. */
export function subOrderButtonsOf(
  state: SubOrderMachineState,
  side: SubOrderSide,
): SubOrderButton[] {
  const available = availableSubOrderTransitions(state, side);
  const buttons: SubOrderButton[] = [];
  for (const event of SUB_ORDER_TRANSITIONS) {
    if (available.includes(event)) {
      buttons.push({ event, blockedBy: null });
      continue;
    }
    const step = nextSubOrderStatus(state, event, side);
    if (!step.ok && step.reason !== "SUB_ORDER_STATUS_INVALID") {
      buttons.push({ event, blockedBy: step.reason });
    }
  }
  return buttons;
}

/** `reason` → whether the page is stale when the server answers it. */
const CONFLICT_REASONS = {
  SUB_ORDER_STATUS_INVALID: true,
  SUB_ORDER_NOT_PAID: true,
  PAYMENT_PENDING: false,
} as const;
type TransitionConflictReason = keyof typeof CONFLICT_REASONS;

export type TransitionErrorKey =
  | `subOrderActions.errors.${"generic" | "invalid" | "notFound"}`
  | `errors.conflict.reason.${TransitionConflictReason}`
  | "errors.conflict.message"
  | "errors.forbidden.message";

export type TransitionActionFailure =
  | { kind: "unauthenticated" }
  | { kind: "failed"; key: TransitionErrorKey; stale: boolean };

type ActionErrorLike = { code: string; reason?: string };

const isConflictReason = (
  reason: string | undefined,
): reason is TransitionConflictReason =>
  reason !== undefined && Object.hasOwn(CONFLICT_REASONS, reason);

/** One failure (src/lib/actions/classify.ts) → the sub-order buttons' message. Every code is a case: a new one fails lint. */
export function transitionFailure(
  failure: HandledFailure,
): TransitionActionFailure {
  const failed = (key: TransitionErrorKey, stale = false) =>
    ({ kind: "failed", key, stale }) as const;
  switch (failure.code) {
    case "VALIDATION":
      return failed("subOrderActions.errors.invalid");
    case "NOT_FOUND":
      return failed("subOrderActions.errors.notFound", true);
    case "FORBIDDEN":
      return failed("errors.forbidden.message");
    case "CONFLICT":
      return isConflictReason(failure.reason)
        ? failed(
            `errors.conflict.reason.${failure.reason}`,
            CONFLICT_REASONS[failure.reason],
          )
        : failed("errors.conflict.message", true);
    case "NETWORK":
    case "INTERNAL":
      return failed("subOrderActions.errors.generic");
  }
}

export function mapTransitionActionError(
  result:
    { validationErrors?: unknown; serverError?: ActionErrorLike } | undefined,
): TransitionActionFailure {
  // The loose type above is what callers and tests pass; the classifier checks the code at run time.
  const outcome = classifyActionResult(
    result as ActionResultLike<unknown> | undefined,
  );
  // A result with data never reaches a map; the old code answered it like no answer.
  const failure = outcome.ok ? ({ code: "NETWORK" } as const) : outcome.failure;
  if (failure.code === "UNAUTHENTICATED") return { kind: "unauthenticated" };
  return transitionFailure(failure);
}
