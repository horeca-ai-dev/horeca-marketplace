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
 * `offered` is the page's decision (the server's balance): a payout only while the platform owes the supplier, a
 * commission payment only while the supplier owes the platform. The dialog stays mounted when the button goes, so
 * a refusal that arrives together with a changed balance is still shown.
 *
 * The amount is typed without a sign and becomes integer cents in `parseLedgerAmount` (no float). There is NO
 * maximum here: a payout above the balance is the domain's 409, shown at the amount field (use-record-result.ts).
 * The description names the current debt (`owedCents`, the domain's balance without its sign), so the admin has the
 * number in front of them. The reference is shown to the supplier in its own ledger.
 */
import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { TextField } from "@/components/domain/form/text-field";
import { LedgerDialog } from "@/components/domain/ledger/ledger-dialog";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/format";
import {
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
  owedCents,
}: {
  kind: keyof typeof ACTIONS;
  /** Show the button (the dialog itself is always there). */
  offered: boolean;
  supplierId: string;
  supplierName: string;
  /** What is owed in this form's direction right now, unsigned — for the description only. */
  owedCents: number;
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
    const parsed = parseLedgerAmount(amount);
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
        <Button type="button" onClick={() => change(true)}>
          {t(`record.${kind}.button`)}
        </Button>
      ) : null}
      <LedgerDialog
        open={open}
        onOpenChange={change}
        title={t(`record.${kind}.title`, { name: supplierName })}
        description={t(`record.${kind}.description`, {
          amount: formatMoney(BigInt(owedCents)),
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
              help={t("record.amount.help")}
              error={
                amountInvalid
                  ? t(`fields.amount.${amountInvalid}`, {
                      max: formatMoney(BigInt(MAX_LEDGER_AMOUNT_CENTS)),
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
