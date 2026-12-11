"use client";

/**
 * The company profile section of /kupac/firma and /dobavljac/firma (D5-A3; matrix:
 * orgProfile.view / orgProfile.update).
 *
 * Everyone in the organization sees the profile. Only the owner (`canEdit`, decided by the page with
 * policy.can) gets "Uredite podatke", which turns the section into an inline form — inline, not a
 * modal: DESIGN.md allows no modals for long forms. The server refuses a member's edit anyway; the
 * UI just does not offer one.
 *
 * The update replaces every company field, so the form sends all of them:
 *   - the tax ID (PIB) changes only through the platform: shown as text, sent back unchanged
 *   - the VAT number is in the form (leaving it out would erase it)
 * Same schema as the server (updateOrgProfileSchema = the registration companySchema).
 */
import { useEffect, type ReactNode } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import { ErrorSummary } from "@/components/domain/form/error-summary";
import { SubmitButton } from "@/components/domain/form/submit-button";
import { TextField } from "@/components/domain/form/text-field";
import { useActionForm } from "@/components/domain/form/use-action-form";
import { useInlineEdit } from "@/components/domain/form/use-inline-edit";
import { notify } from "@/components/domain/toaster";
import { Button } from "@/components/ui/button";
import { invalidPaths } from "@/lib/auth/form-errors";
import {
  companyFailure,
  companyFieldErrorKey,
} from "@/lib/company/form-errors";
import {
  updateOrgProfileSchema,
  type UpdateOrgProfileInput,
} from "@/lib/schemas/company";
import { updateOrgProfileAction } from "@/server/actions/company";
import { DETAIL_LIST, DETAIL_ROW, SECTION_HEADING_ROW } from "./layout";
import type { CompanyProfileView } from "./profile-view";

type FormValues = UpdateOrgProfileInput;
type FormOutput = z.output<typeof updateOrgProfileSchema>;
/** The inputs on screen — every field except the read-only tax ID. */
const EDITABLE = [
  "legalName",
  "vatNumber",
  "addressLine",
  "city",
  "postalCode",
  "contactEmail",
  "contactPhone",
] as const;
type EditableField = (typeof EDITABLE)[number];

const fieldId = (name: string) => `profile-${name}`;

export function CompanyProfile({
  profile,
  canEdit,
}: {
  profile: CompanyProfileView;
  canEdit: boolean;
}) {
  const t = useTranslations();
  // Focus follows the switch: into the form's first field, and back to this button when it closes.
  const { editing, open, close, trigger } = useInlineEdit();
  // A side panel is open on this page (the buyer's location form, `?open=`): its submit is the view's green
  // button, so the profile form's steps back to secondary while both are on screen (one green per view).
  const panelOpen = useSearchParams().has("open");

  return (
    <section aria-labelledby="profile-heading" className="flex flex-col gap-4">
      <div className={SECTION_HEADING_ROW}>
        <h2 id="profile-heading" className="text-xl">
          {t("company.profile.heading")}
        </h2>
        {canEdit && !editing ? (
          <Button ref={trigger} variant="secondary" onClick={open}>
            {t("company.profile.edit")}
          </Button>
        ) : null}
      </div>
      {!canEdit ? (
        <p className="text-sm text-muted-foreground">
          {t("company.profile.ownerOnly")}
        </p>
      ) : null}
      {editing ? (
        <ProfileForm profile={profile} onDone={close} quiet={panelOpen} />
      ) : (
        <ProfileDetails profile={profile} />
      )}
    </section>
  );
}

function ProfileDetails({ profile }: { profile: CompanyProfileView }) {
  const t = useTranslations();
  const notEntered = (
    <span className="text-muted-foreground">
      {t("company.profile.notEntered")}
    </span>
  );
  const rows: [string, ReactNode][] = [
    [t("auth.fields.legalName.label"), profile.legalName],
    [t("auth.fields.taxId.label"), profile.taxId],
    [t("company.profile.fields.vatNumber"), profile.vatNumber ?? notEntered],
    [
      t("company.profile.fields.address"),
      `${profile.addressLine}, ${profile.postalCode} ${profile.city}`,
    ],
    [t("auth.fields.contactEmail.label"), profile.contactEmail],
    [
      t("company.profile.fields.contactPhone"),
      profile.contactPhone ?? notEntered,
    ],
  ];
  return (
    // A two-column specification list (label left, value right, 1 px rows); stacked below `md`.
    <dl className={DETAIL_LIST}>
      {rows.map(([label, value]) => (
        <div key={label} className={DETAIL_ROW}>
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="text-base break-words">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function ProfileForm({
  profile,
  onDone,
  quiet = false,
}: {
  profile: CompanyProfileView;
  onDone: () => void;
  /** The submit is secondary, not green: another view's green button is on screen (SubmitButton). */
  quiet?: boolean;
}) {
  const t = useTranslations();
  const router = useRouter();
  const form = useForm<FormValues, unknown, FormOutput>({
    resolver: zodResolver(updateOrgProfileSchema),
    mode: "onBlur",
    // Focus goes to the error summary instead of the first invalid field.
    shouldFocusError: false,
    // The tax ID has no input: it stays in the values from here and is sent back unchanged.
    defaultValues: {
      legalName: profile.legalName,
      taxId: profile.taxId,
      vatNumber: profile.vatNumber ?? "",
      addressLine: profile.addressLine,
      city: profile.city,
      postalCode: profile.postalCode,
      contactEmail: profile.contactEmail,
      contactPhone: profile.contactPhone ?? "",
    },
  });
  const {
    register,
    getValues,
    setFocus,
    formState: { errors },
  } = form;
  const { onSubmit, pending, formError, focusRequest } = useActionForm(
    updateOrgProfileAction,
    form,
    {
      onSuccess() {
        notify.success(t("company.profile.saved"));
        onDone();
        router.refresh(); // the Server Component reads the saved profile again
      },
      formMessage: (failure) => companyFailure(failure).formKey,
      // The server validates with the same schema: the browser runs it again to find the fields.
      invalidFields: (_failure, values) =>
        invalidPaths(updateOrgProfileSchema, values)
          .filter((path): path is EditableField =>
            (EDITABLE as readonly string[]).includes(path),
          )
          .map((path) => ({ path })),
    },
  );
  // The button that opened the form is gone: the keyboard continues in the first field.
  useEffect(() => setFocus("legalName"), [setFocus]);

  const errorText = (name: EditableField) =>
    errors[name] ? t(companyFieldErrorKey(name, getValues(name))) : undefined;
  const bind = (name: EditableField) => ({
    id: fieldId(name),
    error: errorText(name),
    ...register(name),
  });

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
        items={EDITABLE.flatMap((name) => {
          const text = errorText(name);
          return text ? [{ id: fieldId(name), text }] : [];
        })}
      />
      <TextField
        {...bind("legalName")}
        label={t("auth.fields.legalName.label")}
        autoComplete="organization"
        required
      />
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium">{t("auth.fields.taxId.label")}</p>
        <p className="text-base">{profile.taxId}</p>
        <p className="text-sm text-muted-foreground">
          {t("company.profile.taxIdNote")}
        </p>
      </div>
      <TextField
        {...bind("vatNumber")}
        label={t("company.profile.fields.vatNumberOptional")}
        autoComplete="off"
      />
      <TextField
        {...bind("addressLine")}
        label={t("auth.fields.addressLine.label")}
        autoComplete="street-address"
        required
      />
      <TextField
        {...bind("city")}
        label={t("auth.fields.city.label")}
        autoComplete="address-level2"
        required
      />
      <TextField
        {...bind("postalCode")}
        label={t("auth.fields.postalCode.label")}
        help={t("auth.fields.postalCode.help")}
        inputMode="numeric"
        autoComplete="postal-code"
        required
      />
      <TextField
        {...bind("contactEmail")}
        label={t("auth.fields.contactEmail.label")}
        type="email"
        autoComplete="email"
        required
      />
      <TextField
        {...bind("contactPhone")}
        label={t("auth.fields.contactPhone.label")}
        type="tel"
        autoComplete="tel"
      />
      <div className="grid gap-2 md:grid-cols-2">
        <SubmitButton
          pending={pending}
          label={t("company.profile.submit")}
          pendingLabel={t("company.profile.submitting")}
          quiet={quiet}
        />
        <Button
          type="button"
          variant="secondary"
          disabled={pending}
          onClick={onDone}
        >
          {t("company.profile.cancel")}
        </Button>
      </div>
    </form>
  );
}
