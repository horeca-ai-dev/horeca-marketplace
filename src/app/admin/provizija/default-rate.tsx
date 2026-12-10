"use client";

/**
 * The default commission rate (D11-A2; matrix: settings.update — the platform only): the rate in words, and a
 * secondary "Promijenite stopu" that opens a short dialog. The dialog's submit is the view's one green button.
 *
 * What the help text promises is Member B's code, checked on 03.12.2026:
 * - "only orders placed after the change": `setDefaultCommissionRate` (src/server/domain/ledger.ts:404–433) updates
 *   the one `settings` row and nothing else; checkout reads the rate at that moment
 *   (src/server/domain/create-order.ts:237–240, `app.resolve_commission_bps`) and stores it on the sub-order.
 * - "a supplier's own rate stays": `app.resolve_commission_bps` is `coalesce(supplier override, default)`
 *   (src/server/db/migrations/0005_rls.sql:314), and the service does not touch `supplier_profiles`
 *   (src/lib/schemas/ledger.ts:92).
 *
 * The admin types a percentage ("8", "8,5"); `parsePercentToBps` turns the text into integer basis points — no
 * float (ledger-form.ts). After saving, the page is read again (`router.refresh()`), so the line shows the stored
 * rate. Saving the same rate again changes nothing and is answered like a change.
 */
import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { TextField } from "@/components/domain/form/text-field";
import { LedgerDialog } from "@/components/domain/ledger/ledger-dialog";
import { notify } from "@/components/domain/toaster";
import { Button } from "@/components/ui/button";
import { loadPage } from "@/lib/auth/load-page";
import {
  mapLedgerActionError,
  parsePercentToBps,
  percentText,
  type LedgerErrorKey,
  type RateError,
} from "@/lib/ledger/ledger-form";
import { setDefaultCommissionRateAction } from "@/server/actions/ledger";

export function DefaultRate({ rateBps }: { rateBps: number }) {
  const t = useTranslations();
  const router = useRouter();
  const headingId = useId();
  const fieldId = useId();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [fieldError, setFieldError] = useState<RateError | null>(null);
  const [formError, setFormError] = useState<LedgerErrorKey | null>(null);

  function change(next: boolean) {
    // Every opening starts from the stored rate, not from what was typed and abandoned last time.
    if (next) setText(percentText(rateBps));
    setFieldError(null);
    setFormError(null);
    setOpen(next);
  }

  async function submit() {
    setFormError(null);
    const parsed = parsePercentToBps(text);
    if (!parsed.ok) {
      setFieldError(parsed.error);
      return;
    }
    setFieldError(null);
    const result = await setDefaultCommissionRateAction({
      rateBps: parsed.rateBps,
    }).catch(() => undefined);
    if (result?.data) {
      setOpen(false);
      notify.success(
        t("adminLedger.rate.saved", {
          rate: percentText(result.data.rateBps),
        }),
      );
      router.refresh();
      return;
    }
    const failure = mapLedgerActionError(result);
    if (failure.kind === "unauthenticated") {
      loadPage("/prijava");
      return;
    }
    setFormError(failure.key);
    if (failure.stale) router.refresh();
  }

  return (
    <section
      aria-labelledby={headingId}
      className="mt-8 flex flex-wrap items-end justify-between gap-4"
    >
      <div className="flex flex-col gap-0.5">
        <h2 id={headingId} className="text-sm text-muted-foreground">
          {t("adminLedger.rate.heading")}
        </h2>
        <p className="text-xl">
          {t("adminLedger.rate.value", { rate: percentText(rateBps) })}
        </p>
        <p className="max-w-[70ch] text-sm text-muted-foreground">
          {t("adminLedger.rate.help")}
        </p>
      </div>
      <Button type="button" onClick={() => change(true)}>
        {t("adminLedger.rate.change")}
      </Button>
      <LedgerDialog
        open={open}
        onOpenChange={change}
        title={t("adminLedger.rate.heading")}
        description={t("adminLedger.rate.help")}
        error={formError ? t(formError) : undefined}
        submitLabel={t("adminLedger.rate.submit")}
        pendingLabel={t("adminLedger.dialog.saving")}
        onSubmit={submit}
      >
        {(pending) => (
          <TextField
            id={fieldId}
            label={t("adminLedger.rate.field")}
            help={t("adminLedger.rate.fieldHelp")}
            error={
              fieldError
                ? t(`adminLedger.fields.rate.${fieldError}`)
                : undefined
            }
            value={text}
            onChange={(event) => setText(event.target.value)}
            inputMode="decimal"
            autoComplete="off"
            disabled={pending}
          />
        )}
      </LedgerDialog>
    </section>
  );
}
