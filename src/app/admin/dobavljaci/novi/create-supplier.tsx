"use client";

/**
 * "Create supplier" (D16-A0): the form, and after a successful create the set-password link in its place.
 *
 * THE LINK IS SHOWN ONCE. `createSupplierAction` answers it once; here it lives in ONE place — the `created` state
 * of `CreateSupplier` — and nowhere else:
 *   - never in the URL (success swaps the view in place: no redirect, no query parameter), never in sessionStorage,
 *     localStorage or a cookie, never logged;
 *   - leaving the page (a link, Back, a reload) unmounts this component and the state is gone — `cacheComponents` is
 *     off, so Next.js does not keep a page's state across navigations;
 *   - `pagehide` clears the state, so the browser's back/forward cache cannot bring the page back with the link;
 *   - no read returns it: the supplier list reads company data only.
 * What this cannot hide, by design: the same link is in the owner's e-mail, and its token is in the database until
 * it is used or expires (D16-B0).
 *
 * The form is validated with the contract's own rules (`supplierFormSchema`), in the browser and again on the
 * server. A 409 goes on its field (the owner's e-mail, the tax ID). A second submit cannot start while one runs: it
 * would answer "e-mail already used" and hide the first one's link.
 */
import { useEffect, useRef, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslations } from "next-intl";
import { flushSync } from "react-dom";
import { get, useForm, type FieldError } from "react-hook-form";
import type { z } from "zod";
import { CompanyFields } from "@/app/(public)/registracija/company-fields";
import {
  ErrorSummary,
  useErrorSummary,
} from "@/components/domain/form/error-summary";
import { SubmitButton } from "@/components/domain/form/submit-button";
import { TextField } from "@/components/domain/form/text-field";
import {
  mapCreateSupplierError,
  SUPPLIER_FORM_PATHS,
  supplierFieldErrorKey,
  supplierFormSchema,
  type SupplierFormOutput,
  type SupplierFormPath,
} from "@/lib/admin/supplier-form";
import {
  fieldId,
  invalidPaths,
  TAKEN,
  type FormErrorKey,
} from "@/lib/auth/form-errors";
import { loadPage } from "@/lib/auth/load-page";
import { createSupplierAction } from "@/server/actions/suppliers";
import {
  SetPasswordLinkOnce,
  type CreatedSupplierView,
} from "./set-password-link-once";

/** What the inputs hold (before Zod trims, and turns an empty optional field into "not given"). */
type FormValues = z.input<typeof supplierFormSchema>;

export function CreateSupplier() {
  const [created, setCreated] = useState<CreatedSupplierView | null>(null);

  // The page is being left or frozen (back/forward cache): forget the link now, before the browser keeps the page.
  useEffect(() => {
    if (!created) return;
    const forget = () => flushSync(() => setCreated(null));
    window.addEventListener("pagehide", forget);
    return () => window.removeEventListener("pagehide", forget);
  }, [created]);

  return created ? (
    <SetPasswordLinkOnce {...created} />
  ) : (
    <CreateSupplierForm onCreated={setCreated} />
  );
}

export function CreateSupplierForm({
  onCreated,
}: {
  onCreated: (created: CreatedSupplierView) => void;
}) {
  const t = useTranslations();
  const {
    register,
    handleSubmit,
    getValues,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues, unknown, SupplierFormOutput>({
    resolver: zodResolver(supplierFormSchema),
    mode: "onBlur",
    // Focus goes to the error summary instead of the first invalid field.
    shouldFocusError: false,
    defaultValues: {
      company: {
        legalName: "",
        taxId: "",
        addressLine: "",
        city: "",
        postalCode: "",
        contactEmail: "",
        contactPhone: "",
      },
      owner: { name: "", email: "" },
      iban: "",
    },
  });
  const { focusRequest, focus: focusSummary } = useErrorSummary();
  const [formError, setFormError] = useState<FormErrorKey | null>(null);
  const [leaving, setLeaving] = useState(false);
  // Blocks a second submit that arrives before React has disabled the button.
  const busy = useRef(false);

  const errorText = (path: SupplierFormPath) => {
    const error = get(errors, path) as FieldError | undefined;
    if (!error) return undefined;
    return t(supplierFieldErrorKey(path, getValues(path), error.type));
  };
  const bind = (path: SupplierFormPath) => ({
    id: fieldId(path),
    error: errorText(path),
    ...register(path),
  });

  function fail(key: FormErrorKey | null) {
    busy.current = false;
    setFormError(key);
    focusSummary();
  }

  async function onValid(values: SupplierFormOutput) {
    if (busy.current) return;
    busy.current = true;
    setFormError(null);

    const result = await createSupplierAction(values).catch(() => undefined); // network failure → the generic message

    if (result?.data) {
      // The one place the link goes: the parent's state (see the top of the file).
      onCreated({
        company: values.company.legalName,
        ownerEmail: values.owner.email.toLowerCase(),
        setPasswordUrl: result.data.setPasswordUrl,
        setPasswordExpiresAt: result.data.setPasswordExpiresAt,
      });
      return;
    }
    if (result?.validationErrors) {
      // The server names only "company" / "owner": find the fields with the shared schema.
      for (const path of invalidPaths(supplierFormSchema, getValues())) {
        if ((SUPPLIER_FORM_PATHS as readonly string[]).includes(path)) {
          setError(path as SupplierFormPath, { type: "server" });
        }
      }
      fail("auth.errors.form.validation");
      return;
    }

    const failure = mapCreateSupplierError(result?.serverError);
    switch (failure.kind) {
      case "field":
        setError(failure.path, { type: TAKEN });
        fail(null);
        return;
      case "login":
        setLeaving(true);
        loadPage("/prijava");
        return;
      default:
        fail(failure.formKey);
    }
  }

  return (
    <form
      // No JS yet (slow or failed bundle): a native submit must never put fields in the URL.
      method="post"
      noValidate
      // handleSubmit is called inside the event handler (not while rendering): onValid reads a ref.
      onSubmit={(event) =>
        void handleSubmit(onValid, () => {
          setFormError(null);
          focusSummary();
        })(event)
      }
      className="flex max-w-xl flex-col gap-8"
    >
      <ErrorSummary
        focusRequest={focusRequest}
        title={t("auth.errors.summaryTitle")}
        message={formError ? t(formError) : undefined}
        items={SUPPLIER_FORM_PATHS.flatMap((path) => {
          const text = errorText(path);
          return text ? [{ id: fieldId(path), text }] : [];
        })}
      />

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-4 text-lg font-semibold">
          {t("adminSuppliers.new.companyLegend")}
        </legend>
        <CompanyFields bind={(name) => bind(`company.${name}`)} />
      </fieldset>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-4 text-lg font-semibold">
          {t("adminSuppliers.new.ownerLegend")}
        </legend>
        <p className="max-w-[70ch] text-sm text-muted-foreground">
          {t("adminSuppliers.new.ownerHelp")}
        </p>
        {/* Somebody else's data: the browser must not offer the admin's own name and address. */}
        <TextField
          {...bind("owner.name")}
          label={t("auth.fields.name.label")}
          autoComplete="off"
          required
        />
        <TextField
          {...bind("owner.email")}
          label={t("auth.fields.email.label")}
          type="email"
          autoComplete="off"
          required
        />
      </fieldset>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-4 text-lg font-semibold">
          {t("adminSuppliers.new.bankLegend")}
        </legend>
        <TextField
          {...bind("iban")}
          label={t("company.bank.iban")}
          help={t("adminSuppliers.new.ibanHelp")}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
        />
      </fieldset>

      <SubmitButton
        pending={isSubmitting || leaving}
        label={t("adminSuppliers.new.submit")}
        pendingLabel={t("adminSuppliers.new.submitting")}
      />
    </form>
  );
}
