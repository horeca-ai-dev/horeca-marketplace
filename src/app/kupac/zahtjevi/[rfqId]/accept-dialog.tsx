"use client";

/**
 * „Prihvatate ponudu" — the confirmation before the buyer accepts a quote (S5-A2; ADR 019 §5; matrix:
 * rfqQuote.accept). Accepting places an order, closes the RFQ and rejects the other quotes; none of it can be
 * undone, so the dialog says so and repeats what is ordered: the unit price, the quantity and net / VAT / total
 * for all of it (amounts from the read — nothing is calculated here).
 *
 * The purchase mode is chosen as in the cart, with the cart's own wording (DESIGN.md → fixed wording): card
 * („Platite odmah karticom") and direct („Dobavljač Vam fakturiše direktno"). Only the modes the read offers
 * (`acceptModes`) can be chosen; direct without an active contract stays visible, switched off, with the reason —
 * and without „Zatražite ugovor" (a contract is requested from the cart or the product page).
 *
 * What happens next (src/lib/rfq/accept.ts):
 *   - card: the browser goes to the gateway's hosted page; when the payment could not start, to the order's page,
 *     which offers „Platite";
 *   - direct: the dialog closes, a toast names the order, and the RFQ's page is read again — closed, with the
 *     quote „Prihvaćena" and a link to the order.
 * A stale page (the quote decided or expired, the RFQ closed, the contract ended) closes the dialog, says why in a
 * toast and reads the page again. Any other failure is shown inside the dialog. The submit is the dialog's — and
 * the view's — one green button; a second click cannot start a second accept (and the domain answers 409 to one).
 */
import { useId, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useActionSubmit } from "@/components/domain/form/use-action-submit";
import { MoneyText } from "@/components/domain/money-text";
import { pageHeading } from "@/components/domain/focus-targets";
import { notify } from "@/components/domain/toaster";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  focusAfterClose,
} from "@/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { loadPage } from "@/lib/auth/load-page";
import { formatMoney, formatNumber } from "@/lib/format";
import {
  acceptOptions,
  afterAccept,
  initialAcceptMode,
} from "@/lib/rfq/accept";
import { rfqFailure, type RfqErrorKey } from "@/lib/rfq/errors";
import type { QuoteCells } from "@/lib/rfq/rfq-row";
import type { PurchaseMode } from "@/lib/schemas/checkout";
import { cn } from "@/lib/utils";
import { acceptRfqQuoteAction } from "@/server/actions/rfq";

export type AcceptTarget = { supplierName: string; quote: QuoteCells };

const AMOUNT_ROW = "flex items-baseline justify-between gap-4";

export function AcceptQuoteDialog({
  target,
  quantity,
  onClose,
}: {
  target: AcceptTarget;
  /** The RFQ's quantity with its unit ("500 pak."). */
  quantity: string;
  onClose: () => void;
}) {
  const t = useTranslations();
  const router = useRouter();
  const id = useId();
  const { quote, supplierName } = target;
  const [mode, setMode] = useState<PurchaseMode | null>(() =>
    initialAcceptMode(quote.acceptModes),
  );
  const [error, setError] = useState<RfqErrorKey | null>(null);

  const { submit, pending } = useActionSubmit(acceptRfqQuoteAction, {
    onSuccess(order) {
      const next = afterAccept(order);
      if (next.kind === "pay") window.location.assign(next.url);
      else if (next.kind === "order") loadPage(next.href);
      else {
        notify.success(t("rfq.accept.done", { number: order.number }));
        // The request is closed now: no row offers „Prihvatite" any more.
        focusAfterClose(pageHeading);
        onClose();
        router.refresh();
      }
      // The page is leaving, or the dialog closes with this form in it: the button stays pending.
      return "leaving";
    },
    onFailure(failure) {
      const { key, stale } = rfqFailure(failure);
      if (stale) {
        notify.error(t(key));
        onClose();
        router.refresh();
        return;
      }
      setError(key);
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (mode === null) return;
    setError(null);
    void submit({ quoteId: quote.id, mode });
  }

  const consequence = (option: PurchaseMode, available: boolean) => {
    if (option === "platform") {
      return t("cart.mode.platform.consequence", {
        amount: formatMoney(BigInt(quote.grossCents)),
      });
    }
    return available
      ? t("cart.mode.direct.consequence")
      : t("cart.mode.direct.unavailable");
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent closeLabel={t("rfq.accept.cancel")}>
        <form onSubmit={onSubmit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>
              {t("rfq.accept.title", { supplier: supplierName })}
            </DialogTitle>
            <DialogDescription>{t("rfq.accept.description")}</DialogDescription>
          </DialogHeader>

          <dl className="flex flex-col gap-1 text-sm">
            <div className={AMOUNT_ROW}>
              <dt className="text-muted-foreground">
                {t("rfq.accept.unitPrice")}
              </dt>
              <dd>
                <MoneyText cents={BigInt(quote.unitPriceCents)} tabular />
              </dd>
            </div>
            <div className={AMOUNT_ROW}>
              <dt className="text-muted-foreground">
                {t("rfq.accept.quantity")}
              </dt>
              <dd className="text-right tabular-nums">{quantity}</dd>
            </div>
            <div className={cn(AMOUNT_ROW, "mt-1 border-t border-border pt-2")}>
              <dt className="text-muted-foreground">{t("rfq.accept.net")}</dt>
              <dd>
                <MoneyText cents={BigInt(quote.netCents)} tabular />
              </dd>
            </div>
            <div className={AMOUNT_ROW}>
              <dt className="text-muted-foreground">
                {t("rfq.accept.vat", {
                  rate: formatNumber(quote.vatRateBps / 100),
                })}
              </dt>
              <dd>
                <MoneyText cents={BigInt(quote.vatCents)} tabular />
              </dd>
            </div>
            <div className={cn(AMOUNT_ROW, "font-semibold")}>
              <dt>{t("rfq.accept.gross")}</dt>
              <dd>
                <MoneyText cents={BigInt(quote.grossCents)} tabular />
              </dd>
            </div>
          </dl>

          <RadioGroup
            value={mode ?? ""}
            onValueChange={(value) => {
              if (value === "direct" || value === "platform") setMode(value);
            }}
            disabled={pending}
            aria-label={t("rfq.accept.modeLabel")}
          >
            {acceptOptions(quote.acceptModes).map((option) => {
              const optionId = `${id}-${option.mode}`;
              return (
                <div
                  key={option.mode}
                  data-slot="mode-option"
                  className={cn(
                    "relative flex gap-3 rounded-md border border-border p-4",
                    mode === option.mode && "border-primary bg-selected",
                  )}
                >
                  <RadioGroupItem
                    id={optionId}
                    value={option.mode}
                    disabled={!option.available}
                    aria-describedby={`${optionId}-consequence`}
                    className="mt-0.5"
                  />
                  <div className="min-w-0">
                    <label
                      htmlFor={optionId}
                      className={cn(
                        "block font-medium",
                        // The label's ::after covers the card: a click anywhere on it chooses the option.
                        option.available
                          ? "cursor-pointer after:absolute after:inset-0"
                          : "text-muted-foreground",
                      )}
                    >
                      {t(`cart.mode.${option.mode}.title`)}
                    </label>
                    <p
                      id={`${optionId}-consequence`}
                      className="mt-1 text-sm text-muted-foreground"
                    >
                      {consequence(option.mode, option.available)}
                    </p>
                  </div>
                </div>
              );
            })}
          </RadioGroup>

          {error ? (
            <p
              role="alert"
              className="rounded-md bg-negative-bg p-3 text-sm text-negative-text"
            >
              {t(error)}
            </p>
          ) : null}
          {/* On a phone the dialog is taller than the screen: the buttons stay at its bottom edge while it scrolls. */}
          <DialogFooter className="max-md:sticky max-md:bottom-0 max-md:-mx-6 max-md:-mb-6 max-md:border-t max-md:border-border max-md:bg-background max-md:px-6 max-md:py-4">
            <Button type="button" onClick={onClose} disabled={pending}>
              {t("rfq.accept.cancel")}
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={pending || mode === null}
            >
              {pending ? (
                <>
                  <span
                    aria-hidden="true"
                    className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
                  />
                  {t("rfq.accept.submitting")}
                </>
              ) : (
                t("rfq.accept.submit")
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
