"use client";

/**
 * The supplier's quote form (S5-A1; ADR 019 §3; matrix: rfqQuote.submit): net unit price, VAT rate, lead time,
 * valid until and an optional note — for the RFQ's whole quantity. ONE quote per RFQ, never edited: the intro says
 * so before the supplier sends it.
 *
 * - Fields hold text; `validateQuoteForm` (src/lib/rfq/forms.ts) turns them into the action's input with the
 *   contract's own schema. The price is typed with a decimal comma and becomes integer cents — the form shows no
 *   total, because it calculates nothing (rule 7); the sent quote shows the amounts the server computed.
 * - The VAT rates are the platform's (read by the page); the date field is limited to the window the domain
 *   accepts (today … +90 days, the database's clock).
 * - Sent: a toast, and the page is read again — it then shows the quote instead of this form.
 * - A stale page (the RFQ closed, the last day passed, quoted in another tab, the supplier suspended) says why in
 *   a toast and is read again too. Anything else stays in the form, on its field where the domain names one.
 * - The submit is the page's one green button.
 */
import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Field } from "@/components/domain/form/field";
import { SubmitButton } from "@/components/domain/form/submit-button";
import { TextField } from "@/components/domain/form/text-field";
import { useActionSubmit } from "@/components/domain/form/use-action-submit";
import { notify } from "@/components/domain/toaster";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatNumber } from "@/lib/format";
import type { RfqErrorKey } from "@/lib/rfq/errors";
import { rfqFailure } from "@/lib/rfq/errors";
import {
  validateQuoteForm,
  type DateWindow,
  type QuoteFieldErrors,
  type QuoteFormValues,
} from "@/lib/rfq/forms";
import { RFQ_LEAD_TIME_MAX_DAYS, RFQ_NOTE_MAX } from "@/lib/schemas/rfq";
import { submitRfqQuoteAction } from "@/server/actions/rfq";

export function QuoteForm({
  rfqId,
  intro,
  unit,
  vatRates,
  window,
  lastDay,
}: {
  rfqId: string;
  /** The sentence above the fields (the quantity the quote is for; "cannot be changed"). */
  intro: string;
  /** The RFQ's unit, as its short label ("kom"). */
  unit: string;
  /** The platform's VAT rates in basis points. */
  vatRates: readonly number[];
  /** Today and the last day „valid until" may be, in Podgorica. */
  window: DateWindow;
  /** `window.last` as DD.MM.YYYY, for the help text. */
  lastDay: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [values, setValues] = useState<QuoteFormValues>({
    price: "",
    vatRateBps: "",
    leadTimeDays: "",
    validUntil: "",
    note: "",
  });
  const [errors, setErrors] = useState<QuoteFieldErrors>({});
  const [formError, setFormError] = useState<RfqErrorKey | null>(null);
  const set = (field: keyof QuoteFormValues, value: string) =>
    setValues((current) => ({ ...current, [field]: value }));

  const { submit, pending } = useActionSubmit(submitRfqQuoteAction, {
    onSuccess() {
      notify.success(t("rfq.quote.sent"));
      router.refresh();
      // The page comes back with the quote in this form's place: the button stays pending until then.
      return "leaving";
    },
    onFailure(failure) {
      const { key, fields, stale } = rfqFailure(failure);
      if (stale) {
        notify.error(t(key));
        router.refresh();
        return;
      }
      setErrors({
        vatRateBps: fields.vatRateBps,
        validUntil: fields.validUntil,
      });
      setFormError(key);
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    const result = validateQuoteForm(rfqId, values, window, vatRates);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    void submit(result.input);
  }

  return (
    <form
      // No JS yet (slow or failed bundle): a native submit must never put fields in the URL.
      method="post"
      noValidate
      onSubmit={onSubmit}
      className="flex max-w-xl flex-col gap-4"
    >
      <p className="max-w-[70ch] text-sm text-muted-foreground">{intro}</p>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <TextField
          id="quote-price"
          label={t("rfq.quote.fields.price.label")}
          help={t("rfq.quote.fields.price.help", { unit })}
          value={values.price}
          onChange={(event) => set("price", event.target.value)}
          error={errors.price ? t(errors.price) : undefined}
          inputMode="decimal"
          autoComplete="off"
          required
          disabled={pending}
          className="pr-10"
          aria-describedby="quote-price-unit"
          trailing={
            <span
              id="quote-price-unit"
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground"
            >
              €
            </span>
          }
        />
        <Field
          id="quote-vat"
          label={t("rfq.quote.fields.vat.label")}
          error={errors.vatRateBps ? t(errors.vatRateBps) : undefined}
          required
        >
          {(control) => (
            <Select
              value={values.vatRateBps}
              onValueChange={(value) => set("vatRateBps", value)}
              disabled={pending}
            >
              <SelectTrigger {...control}>
                <SelectValue
                  placeholder={t("rfq.quote.fields.vat.placeholder")}
                />
              </SelectTrigger>
              <SelectContent>
                {vatRates.map((bps) => (
                  <SelectItem key={bps} value={String(bps)}>
                    {t("rfq.quotes.vatRate", { rate: formatNumber(bps / 100) })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
        <TextField
          id="quote-lead-time"
          label={t("rfq.quote.fields.leadTime.label")}
          help={t("rfq.quote.fields.leadTime.help")}
          value={values.leadTimeDays}
          onChange={(event) => set("leadTimeDays", event.target.value)}
          error={errors.leadTimeDays ? t(errors.leadTimeDays) : undefined}
          inputMode="numeric"
          autoComplete="off"
          maxLength={String(RFQ_LEAD_TIME_MAX_DAYS).length}
          required
          disabled={pending}
        />
        <TextField
          id="quote-valid-until"
          type="date"
          label={t("rfq.quote.fields.validUntil.label")}
          help={t("rfq.quote.fields.validUntil.help", { last: lastDay })}
          value={values.validUntil}
          min={window.today}
          max={window.last}
          onChange={(event) => set("validUntil", event.target.value)}
          error={errors.validUntil ? t(errors.validUntil) : undefined}
          required
          disabled={pending}
        />
      </div>
      <Field
        id="quote-note"
        label={t("rfq.quote.fields.note.label")}
        error={errors.note ? t(errors.note) : undefined}
      >
        {(control) => (
          <Textarea
            {...control}
            value={values.note}
            onChange={(event) => set("note", event.target.value)}
            maxLength={RFQ_NOTE_MAX}
            disabled={pending}
          />
        )}
      </Field>
      {formError ? (
        <p
          role="alert"
          className="rounded-md bg-negative-bg p-3 text-sm text-negative-text"
        >
          {t(formError)}
        </p>
      ) : null}
      <SubmitButton
        pending={pending}
        label={t("rfq.quote.submit")}
        pendingLabel={t("rfq.quote.submitting")}
      />
    </form>
  );
}
