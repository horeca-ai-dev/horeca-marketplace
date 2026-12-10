"use client";

/**
 * "Evidentirajte ispravku" (D11-A2; matrix: ledger.recordAdjustment — the platform only): the secondary button on a
 * supplier's ledger page and its short dialog. Always offered: a correction does not depend on the balance.
 *
 * The admin never types a sign. The direction is chosen IN WORDS — two radio options, each with one sentence saying
 * what it does to the debt (DESIGN.md → Ledger: never a bare + / −) — and the amount is typed unsigned;
 * `signedAdjustmentCents` (ledger-form.ts) then gives the entry its sign: "U korist dobavljača" +, "Na teret
 * dobavljača" −. No direction is preselected: a default would be a guess about money.
 *
 * The reason is required (`recordAdjustmentSchema`) and is stored as the entry's description, which the supplier
 * reads in its own ledger — the help text says so. The ledger is append-only (rule 9): a wrong adjustment is
 * corrected by another one, which the description tells the admin.
 */
import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { Field } from "@/components/domain/form/field";
import { TextField } from "@/components/domain/form/text-field";
import { LedgerDialog } from "@/components/domain/ledger/ledger-dialog";
import { Button } from "@/components/ui/button";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { formatMoney } from "@/lib/format";
import {
  ADJUSTMENT_DIRECTIONS,
  parseLedgerAmount,
  signedAdjustmentCents,
  type AmountError,
} from "@/lib/ledger/ledger-form";
import type { EntryDirection } from "@/lib/ledger/ledger-view";
import { MAX_LEDGER_AMOUNT_CENTS } from "@/lib/schemas/ledger";
import { cn } from "@/lib/utils";
import { recordAdjustmentAction } from "@/server/actions/ledger";
import { useRecordResult } from "./use-record-result";

/** `recordAdjustmentSchema`: the reason's limit. */
const REASON_MAX = 500;

export function RecordAdjustment({
  supplierId,
  supplierName,
}: {
  supplierId: string;
  supplierName: string;
}) {
  const t = useTranslations("adminLedger");
  const id = useId();
  const [open, setOpen] = useState(false);
  const [direction, setDirection] = useState<EntryDirection | null>(null);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [directionMissing, setDirectionMissing] = useState(false);
  const [amountInvalid, setAmountInvalid] = useState<AmountError | null>(null);
  const [reasonMissing, setReasonMissing] = useState(false);
  const answer = useRecordResult("adjustment", () => setOpen(false));

  function change(next: boolean) {
    // Every opening is a new entry: nothing typed, chosen or refused last time is kept.
    if (next) {
      setDirection(null);
      setAmount("");
      setReason("");
    }
    setDirectionMissing(false);
    setAmountInvalid(null);
    setReasonMissing(false);
    answer.reset();
    setOpen(next);
  }

  async function submit() {
    answer.reset();
    const parsed = parseLedgerAmount(amount);
    const description = reason.trim();
    // Every field says what is wrong with it at once, not one per attempt.
    setDirectionMissing(direction === null);
    setAmountInvalid(parsed.ok ? null : parsed.error);
    setReasonMissing(description === "");
    if (direction === null || !parsed.ok || description === "") return;
    answer.settle(
      await recordAdjustmentAction({
        supplierId,
        amountCents: signedAdjustmentCents(direction, parsed.cents),
        description,
      }).catch(() => undefined),
    );
  }

  return (
    <>
      <Button type="button" onClick={() => change(true)}>
        {t("record.adjustment.button")}
      </Button>
      <LedgerDialog
        open={open}
        onOpenChange={change}
        title={t("record.adjustment.title", { name: supplierName })}
        description={t("record.adjustment.description")}
        error={answer.formError}
        submitLabel={t("record.adjustment.submit")}
        pendingLabel={t("dialog.saving")}
        onSubmit={submit}
      >
        {(pending) => (
          <>
            <Field
              id={`${id}-direction`}
              label={t("record.adjustment.direction.label")}
              error={
                directionMissing
                  ? t("record.adjustment.direction.required")
                  : undefined
              }
            >
              {(control) => (
                <RadioGroup
                  {...control}
                  // A <label for> does not name a radiogroup (it is not a form control): name it here too.
                  aria-label={t("record.adjustment.direction.label")}
                  value={direction ?? ""}
                  onValueChange={(value) =>
                    setDirection(value as EntryDirection)
                  }
                  disabled={pending}
                >
                  {ADJUSTMENT_DIRECTIONS.map((option) => (
                    <div
                      key={option}
                      className={cn(
                        "relative flex gap-3 rounded-md border border-border p-3",
                        direction === option && "border-primary bg-selected",
                      )}
                    >
                      <RadioGroupItem
                        id={`${id}-${option}`}
                        value={option}
                        aria-describedby={`${id}-${option}-consequence`}
                        className="mt-0.5"
                      />
                      <div className="min-w-0">
                        <label
                          htmlFor={`${id}-${option}`}
                          // ::after covers the card: a click anywhere on it chooses the option.
                          className="block cursor-pointer font-medium after:absolute after:inset-0"
                        >
                          {t(`record.adjustment.direction.${option}.title`)}
                        </label>
                        <p
                          id={`${id}-${option}-consequence`}
                          className="mt-1 text-sm text-muted-foreground"
                        >
                          {t(
                            `record.adjustment.direction.${option}.consequence`,
                          )}
                        </p>
                      </div>
                    </div>
                  ))}
                </RadioGroup>
              )}
            </Field>
            <TextField
              id={`${id}-amount`}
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
            <Field
              id={`${id}-reason`}
              label={t("record.adjustment.reason.label")}
              help={t("record.adjustment.reason.help", { max: REASON_MAX })}
              error={
                reasonMissing
                  ? t("record.adjustment.reason.required")
                  : undefined
              }
            >
              {(control) => (
                <Textarea
                  {...control}
                  value={reason}
                  maxLength={REASON_MAX}
                  disabled={pending}
                  onChange={(event) => setReason(event.target.value)}
                />
              )}
            </Field>
          </>
        )}
      </LedgerDialog>
    </>
  );
}
