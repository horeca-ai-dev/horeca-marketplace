/**
 * A sub-order's cancel reason, as stored (D12-A1): a person's reason is free text; the SYSTEM stores a code
 * (`SYSTEM_CANCEL_REASONS`, written by `app.system_cancel_sub_order`). Every place that shows a reason — the panels,
 * the sub-order card, the timeline — asks here and translates a code with `subOrderCancelReason.<code>` (the status
 * e-mail uses the same keys).
 *
 * Known edge: a person who types exactly a code gets it shown in words. Harmless, and `cancel_reason` alone cannot
 * tell the two apart.
 */
import {
  SYSTEM_CANCEL_REASONS,
  type SystemCancelReason,
} from "@/lib/schemas/order";

/** The code if `reason` is one of the system's, otherwise `null` (free text: show it as written). */
export function systemCancelReasonOf(
  reason: string | null,
): SystemCancelReason | null {
  return SYSTEM_CANCEL_REASONS.find((code) => code === reason) ?? null;
}
