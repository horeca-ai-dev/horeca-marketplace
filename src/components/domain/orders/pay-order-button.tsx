"use client";

/**
 * „Platite" / „Platite ponovo" (D11-A5; matrix: payment.payByCard; contract `src/lib/schemas/payment.ts`). The
 * caller decides whether it is shown (`canPayOrder` — an `unpaid` order only) and makes it the view's one primary
 * button (DESIGN.md: one green per view).
 *
 *   redirect     → a full page load of the gateway's hosted card page; the button stays pending while it leaves
 *   unavailable  → a short "try again" message under the button (role="alert"); the button works again
 *   NOT_FOUND / NOTHING_TO_PAY (stale) → the text in a toast that stays until dismissed, and the page is read again
 *                  — which usually removes this button, so an inline message would vanish with it
 *   other errors → their text under the button
 * A ref, not only `disabled`, stops a second request while the first is running (a double click lands before the
 * re-render). `payOrder` itself would pick up the same attempt anyway — the buyer never pays twice.
 */
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { notify } from "@/components/domain/toaster";
import { Button } from "@/components/ui/button";
import { loadPage } from "@/lib/auth/load-page";
import {
  mapPayOrderActionError,
  type PayOrderErrorKey,
} from "@/lib/orders/pay";
import { cn } from "@/lib/utils";
import { payOrderAction } from "@/server/actions/payments";

type Message = PayOrderErrorKey | "buyerOrders.pay.unavailable";

export function PayOrderButton({
  orderId,
  again = false,
  fullWidth = false,
}: {
  orderId: string;
  /** After a declined card: „Platite ponovo". */
  again?: boolean;
  /** In a summary column (the confirmation page), like the buttons around it. */
  fullWidth?: boolean;
}) {
  const t = useTranslations();
  const router = useRouter();
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);

  async function pay() {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setMessage(null);
    const result = await payOrderAction({ orderId }).catch(() => undefined);

    const answer = result?.data;
    if (answer?.status === "redirect") {
      // The page is leaving: the button stays pending.
      window.location.assign(answer.redirectUrl);
      return;
    }
    if (answer?.status === "unavailable") {
      busy.current = false;
      setPending(false);
      setMessage("buyerOrders.pay.unavailable");
      return;
    }
    const failure = mapPayOrderActionError(result);
    if (failure.kind === "unauthenticated") {
      loadPage("/prijava");
      return;
    }
    busy.current = false;
    setPending(false);
    if (failure.stale) {
      notify.error(t(failure.key));
      router.refresh();
      return;
    }
    setMessage(failure.key);
  }

  return (
    <div
      data-slot="pay-order"
      className={cn(
        "flex flex-col gap-2",
        fullWidth ? "items-stretch" : "items-start",
      )}
    >
      <Button
        type="button"
        variant="primary"
        disabled={pending}
        onClick={() => void pay()}
      >
        {pending ? (
          <>
            <span
              aria-hidden="true"
              className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
            />
            {t("buyerOrders.pay.pending")}
          </>
        ) : (
          t(again ? "buyerOrders.pay.buttonAgain" : "buyerOrders.pay.button")
        )}
      </Button>
      {message ? (
        <p role="alert" className="text-sm text-negative-text">
          {t(message)}
        </p>
      ) : null}
    </div>
  );
}
