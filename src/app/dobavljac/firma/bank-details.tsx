"use client";

/**
 * Bank details on /dobavljac/firma (D5-A3; matrix: supplierProfile.viewBankDetails /
 * .updateBankDetails — the supplier's OWNER only).
 *
 * The page decides with policy.can and passes either the IBAN (owner) or nothing (member). A member
 * gets only the sentence "Samo vlasnik firme može vidjeti bankovne podatke." — the IBAN is never read
 * for them, so it is never in the page.
 *
 * The owner changes the IBAN inline (one field). The shared ibanSchema accepts spaces and lower case
 * and checks the Montenegrin format and the mod-97 check digits — in the browser and again on the server.
 */
import { useEffect } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import { ErrorSummary } from "@/components/domain/form/error-summary";
import { SubmitButton } from "@/components/domain/form/submit-button";
import { TextField } from "@/components/domain/form/text-field";
import { useActionForm } from "@/components/domain/form/use-action-form";
import { useInlineEdit } from "@/components/domain/form/use-inline-edit";
import { notify } from "@/components/domain/toaster";
import {
  DETAIL_LIST,
  DETAIL_ROW,
  SECTION_HEADING_ROW,
} from "@/components/domain/company/layout";
import { Button } from "@/components/ui/button";
import {
  companyFailure,
  companyFieldErrorKey,
  groupIban,
} from "@/lib/company/form-errors";
import {
  updateBankDetailsSchema,
  type UpdateBankDetailsInput,
} from "@/lib/schemas/company";
import { updateBankDetailsAction } from "@/server/actions/company";

const IBAN_ID = "bank-iban";

export function BankDetails(
  props: { canView: true; iban: string | null } | { canView: false },
) {
  const t = useTranslations();
  // Focus follows the switch: into the IBAN field, and back to this button when the form closes.
  const { editing, open, close, trigger } = useInlineEdit();

  return (
    <section
      aria-labelledby="bank-heading"
      className="mt-8 flex flex-col gap-4"
    >
      <div className={SECTION_HEADING_ROW}>
        <h2 id="bank-heading" className="text-xl">
          {t("company.bank.heading")}
        </h2>
        {props.canView && !editing ? (
          <Button ref={trigger} variant="secondary" onClick={open}>
            {props.iban ? t("company.bank.edit") : t("company.bank.add")}
          </Button>
        ) : null}
      </div>
      {!props.canView ? (
        <p className="text-base text-muted-foreground">
          {t("company.bank.ownerOnly")}
        </p>
      ) : (
        <>
          <p className="max-w-[70ch] text-sm text-muted-foreground">
            {t("company.bank.description")}
          </p>
          {editing ? (
            <IbanForm iban={props.iban} onDone={close} />
          ) : (
            <dl className={DETAIL_LIST}>
              <div className={DETAIL_ROW}>
                <dt className="text-sm text-muted-foreground">
                  {t("company.bank.iban")}
                </dt>
                <dd className="text-base">
                  {props.iban ? (
                    groupIban(props.iban)
                  ) : (
                    <span className="text-muted-foreground">
                      {t("company.bank.none")}
                    </span>
                  )}
                </dd>
              </div>
            </dl>
          )}
        </>
      )}
    </section>
  );
}

export function IbanForm({
  iban,
  onDone,
}: {
  iban: string | null;
  onDone: () => void;
}) {
  const t = useTranslations();
  const router = useRouter();
  const form = useForm<
    UpdateBankDetailsInput,
    unknown,
    z.output<typeof updateBankDetailsSchema>
  >({
    resolver: zodResolver(updateBankDetailsSchema),
    mode: "onBlur",
    shouldFocusError: false,
    defaultValues: { iban: iban ? groupIban(iban) : "" },
  });
  const {
    register,
    getValues,
    setFocus,
    formState: { errors },
  } = form;
  const { onSubmit, pending, formError, focusRequest } = useActionForm(
    updateBankDetailsAction,
    form,
    {
      onSuccess() {
        notify.success(t("company.bank.saved"));
        onDone();
        router.refresh();
      },
      formMessage: (failure) => companyFailure(failure).formKey,
      // One field: any input rejection is about the IBAN.
      invalidFields: () => [{ path: "iban" }],
    },
  );
  // The button that opened the form is gone: the keyboard continues in the field.
  useEffect(() => setFocus("iban"), [setFocus]);

  const errorText = errors.iban
    ? t(companyFieldErrorKey("iban", getValues("iban")))
    : undefined;

  return (
    <form
      // No JS yet (slow or failed bundle): a native submit must never put fields in the URL.
      method="post"
      noValidate
      onSubmit={onSubmit}
      className="flex max-w-xl flex-col gap-4"
    >
      <ErrorSummary
        focusRequest={focusRequest}
        title={t("auth.errors.summaryTitle")}
        message={formError ? t(formError) : undefined}
        items={errorText ? [{ id: IBAN_ID, text: errorText }] : []}
      />
      <TextField
        id={IBAN_ID}
        {...register("iban")}
        error={errorText}
        label={t("company.bank.iban")}
        help={t("company.bank.ibanHelp")}
        autoComplete="off"
        spellCheck={false}
        required
        requiredMark={false}
      />
      <div className="grid gap-2 md:grid-cols-2">
        <SubmitButton
          pending={pending}
          label={t("company.bank.submit")}
          pendingLabel={t("company.bank.submitting")}
        />
        <Button
          type="button"
          variant="secondary"
          disabled={pending}
          onClick={onDone}
        >
          {t("company.bank.cancel")}
        </Button>
      </div>
    </form>
  );
}
