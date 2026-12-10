"use client";

/**
 * "Evidentirajte isplatu" and "Evidentirajte uplatu provizije" (D11-A2; matrix: ledger.recordPayout /
 * .recordCommissionPayment — the platform only): the secondary button on a supplier's ledger page and its short
 * dialog. One component, because the two forms are the same — a positive amount and an optional bank reference —
 * and differ only in the action and the words:
 *
 *   payout             the platform paid the supplier        → `recordPayoutAction` (stored as −amount)
 *   commissionPayment  the supplier paid its commission      → `recordCommissionPaymentAction` (+amount)
 *
 * `offered` is the page's decision (the server's figures): a payout only while the platform owes the supplier, a
 * commission payment only while the supplier owes the platform. The dialog stays mounted when the button goes, so
 * a refusal that arrives together with a changed balance is still shown.
 *
 * The payout follows what may be paid out NOW, not the balance (#200; `payoutOffer`, admin-ledger.ts): the domain's
 * `availableForPayoutCents` leaves out card sub-orders the buyer has not paid yet.
 *   - All of the balance awaits card payment → the button is shown DISABLED, and the page writes the reason in words
 *     next to it (`blockedReasonId` ties the two for screen readers; DESIGN.md → States, "Disabled").
 *   - Otherwise the description and the amount's help name the maximum (`maxCents`), and an amount above it is
 *     refused at the field before anything is sent (`parseLedgerAmount`). The page's number can be stale, so the
 *     domain's 409 is still handled and shown at the same field (use-record-result.ts).
 * A commission payment is limited to what the supplier owes (`maxCents` = the debt on the page), with its own text
 * above it (`amountErrorKey`). The page's number can be stale here too, so the domain's 409
 * (`COMMISSION_PAYMENT_EXCEEDS_DEBT`, issue #256) is handled and shown at the same field (use-record-result.ts).
 *
 * The amount is typed without a sign and becomes integer cents in `parseLedgerAmount` (no float). The description
 * names `statedCents` — the payout's maximum, or what the supplier owes — so the admin has the number in front of
 * them. The reference is shown to the supplier in its own ledger.
 */
import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { TextField } from "@/components/domain/form/text-field";
import { LedgerDialog } from "@/components/domain/ledger/ledger-dialog";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import {
  amountErrorKey,
  optionalText,
  parseLedgerAmount,
  type AmountError,
} from "@/lib/ledger/ledger-form";
import { MAX_LEDGER_AMOUNT_CENTS } from "@/lib/schemas/ledger";
import {
  recordCommissionPaymentAction,
  recordPayoutAction,
} from "@/server/actions/ledger";
import { useRecordResult } from "./use-record-result";

const ACTIONS = {
  payout: recordPayoutAction,
  commissionPayment: recordCommissionPaymentAction,
} as const;

/** `recordPayoutSchema` / `recordCommissionPaymentSchema`: the reference's limit. */
const REFERENCE_MAX = 100;

export function RecordAmount({
  kind,
  offered,
  supplierId,
  supplierName,
  statedCents,
  maxCents,
  blockedReasonId,
}: {
  kind: keyof typeof ACTIONS;
  /** Show the button (the dialog itself is always there). */
  offered: boolean;
  supplierId: string;
  supplierName: string;
  /** The amount the description names: what may be paid out now, or what the supplier owes. Unsigned. */
  statedCents: number;
  /** The limit: a payout's `availableForPayoutCents`, a commission payment's debt; undefined = none in the form. */
  maxCents?: number;
  /** Set = the button is shown disabled; the id of the page's text that says why. */
  blockedReasonId?: string;
}) {
  const t = useTranslations("adminLedger");
  const amountId = useId();
  const referenceId = useId();
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [amountInvalid, setAmountInvalid] = useState<AmountError | null>(null);
  const answer = useRecordResult(kind, () => setOpen(false));

  function change(next: boolean) {
    // Every opening is a new entry: nothing typed or refused last time is kept.
    if (next) {
      setAmount("");
      setReference("");
    }
    setAmountInvalid(null);
    answer.reset();
    setOpen(next);
  }

  async function submit() {
    answer.reset();
    const parsed = parseLedgerAmount(amount, maxCents);
    if (!parsed.ok) {
      setAmountInvalid(parsed.error);
      return;
    }
    setAmountInvalid(null);
    answer.settle(
      await ACTIONS[kind]({
        supplierId,
        amountCents: parsed.cents,
        reference: optionalText(reference),
      }).catch(() => undefined),
    );
  }

  return (
    <>
      {offered ? (
        <Button
          type="button"
          onClick={() => change(true)}
          disabled={blockedReasonId !== undefined}
          aria-describedby={blockedReasonId}
        >
          {t(`record.${kind}.button`)}
        </Button>
      ) : null}
      <LedgerDialog
        open={open}
        onOpenChange={change}
        title={t(`record.${kind}.title`, { name: supplierName })}
        description={t(`record.${kind}.description`, {
          amount: formatMoney(BigInt(statedCents)),
        })}
        error={answer.formError}
        submitLabel={t(`record.${kind}.submit`)}
        pendingLabel={t("dialog.saving")}
        onSubmit={submit}
      >
        {(pending) => (
          <>
            <TextField
              id={amountId}
              label={t("record.amount.label")}
              required
              help={
                maxCents === undefined
                  ? t("record.amount.help")
                  : `${t("record.amount.help")} ${t("record.amount.max", {
                      amount: formatMoney(BigInt(maxCents)),
                    })}`
              }
              error={
                amountInvalid
                  ? t(`fields.amount.${amountErrorKey(kind, amountInvalid)}`, {
                      // `aboveAvailable` only arises with a limit; every other rule names the general maximum.
                      max: formatMoney(
                        BigInt(
                          amountInvalid === "aboveAvailable" &&
                            maxCents !== undefined
                            ? maxCents
                            : MAX_LEDGER_AMOUNT_CENTS,
                        ),
                      ),
                    })
                  : answer.amountError
              }
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
              inputMode="decimal"
              autoComplete="off"
              disabled={pending}
            />
            <TextField
              id={referenceId}
              label={t("record.reference.label")}
              help={t("record.reference.help", { max: REFERENCE_MAX })}
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              maxLength={REFERENCE_MAX}
              autoComplete="off"
              disabled={pending}
            />
          </>
        )}
      </LedgerDialog>
    </>
  );
}
