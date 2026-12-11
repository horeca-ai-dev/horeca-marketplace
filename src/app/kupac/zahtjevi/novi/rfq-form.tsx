"use client";

/**
 * The form of a new request for quote (S5-A1; ADR 019 §1–2; matrix: rfq.create): one item in free text — title,
 * optional description, quantity and unit, the last day for quotes, the delivery location — and the 1–5 suppliers
 * that get it.
 *
 * - Fields hold text; `validateRfqForm` (src/lib/rfq/forms.ts) turns them into the action's input with the
 *   contract's own schema. The date field is limited to the window the domain accepts (today … +60 days).
 * - Suppliers are checkboxes with their names; one with an active contract says that a direct purchase will be
 *   possible. The line under the list is always there and counts the choice; at the limit the other boxes are
 *   switched off and the same line says why (a disabled control has its reason next to it).
 * - Without a delivery location, or without any supplier to name, the form cannot be sent: the submit is off and
 *   the reason — with the next step — is next to it.
 * - Sent: a toast with the RFQ's number and its own page opens. A failure stays in the form, on its field where
 *   the domain names one; when the page's own data went stale (the location archived) it is read again.
 * - The submit is the page's one green button.
 */
import { useState, type FormEvent } from "react";
import { CircleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Field } from "@/components/domain/form/field";
import { TextField } from "@/components/domain/form/text-field";
import { useActionSubmit } from "@/components/domain/form/use-action-submit";
import { TEXT_LINK_QUIET } from "@/components/domain/text-link";
import { notify } from "@/components/domain/toaster";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Icon } from "@/components/ui/icon";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { rfqFailure, type RfqErrorKey } from "@/lib/rfq/errors";
import {
  RFQ_MAX_SUPPLIERS,
  toggleSupplier,
  validateRfqForm,
  type DateWindow,
  type RfqFieldErrors,
  type RfqFormValues,
} from "@/lib/rfq/forms";
import { rfqHref } from "@/lib/rfq/paths";
import { PRODUCT_UNITS } from "@/lib/schemas/product";
import {
  RFQ_DESCRIPTION_MAX,
  RFQ_TITLE_MAX,
  type RfqSupplierOption,
  type RfqUnit,
} from "@/lib/schemas/rfq";
import { createRfqAction } from "@/server/actions/rfq";

const COMPANY_HREF = "/kupac/firma";

/** The form's fields in page order, with the element that takes the focus when the field has an error. */
const ERROR_TARGETS = [
  ["title", "rfq-title"],
  ["description", "rfq-description"],
  ["quantity", "rfq-quantity"],
  ["quotesDueOn", "rfq-due"],
  ["deliveryLocationId", "rfq-location"],
  ["supplierOrgIds", "rfq-suppliers"],
] as const satisfies readonly (readonly [keyof RfqFieldErrors, string])[];

/**
 * After a failed submit: focus the first field with an error (D20-A1). The submit button is at the end of a long
 * form — on a phone the errors appeared off screen and the button seemed to do nothing. The field's error text is
 * tied to it (`aria-describedby`) and sits in a live region, so it is read too.
 */
function focusFirstError(
  errors: Partial<Record<keyof RfqFieldErrors, unknown>>,
) {
  const first = ERROR_TARGETS.find(([field]) => errors[field]);
  if (first) document.getElementById(first[1])?.focus();
}

type LocationOption = { id: string; label: string; city: string };

export function RfqForm({
  suppliers,
  locations,
  window,
  lastDay,
}: {
  /** The suppliers the buyer may name, by name. */
  suppliers: RfqSupplierOption[];
  /** The buyer's own, not archived locations, the default first. */
  locations: LocationOption[];
  /** Today and the last day for quotes the domain accepts, in Podgorica. */
  window: DateWindow;
  /** `window.last` as DD.MM.YYYY, for the help text. */
  lastDay: string;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [values, setValues] = useState<RfqFormValues>({
    title: "",
    description: "",
    quantity: "",
    unit: PRODUCT_UNITS[0],
    quotesDueOn: "",
    // The default location comes first; with one location there is nothing to choose.
    deliveryLocationId: locations[0]?.id ?? "",
    supplierOrgIds: [],
  });
  const [errors, setErrors] = useState<RfqFieldErrors>({});
  const [formError, setFormError] = useState<RfqErrorKey | null>(null);
  const set = <F extends keyof RfqFormValues>(
    field: F,
    value: RfqFormValues[F],
  ) => setValues((current) => ({ ...current, [field]: value }));

  const selected = values.supplierOrgIds;
  const atLimit = selected.length >= RFQ_MAX_SUPPLIERS;
  const noLocations = locations.length === 0;
  const noSuppliers = suppliers.length === 0;
  const blocked = noLocations || noSuppliers;

  const { submit, pending } = useActionSubmit(createRfqAction, {
    onSuccess(created) {
      notify.success(t("rfq.form.created", { number: created.number }));
      router.push(rfqHref("buyer", created.id));
      // The page is leaving: the button stays "sending".
      return "leaving";
    },
    onFailure(failure) {
      const { key, fields, stale } = rfqFailure(failure);
      setErrors({
        quotesDueOn: fields.quotesDueOn,
        supplierOrgIds: fields.supplierOrgIds,
      });
      focusFirstError(fields);
      setFormError(key);
      // The suppliers or the locations on the page are no longer what the server has: read them again.
      if (stale || fields.supplierOrgIds) router.refresh();
    },
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (blocked) return;
    setFormError(null);
    const result = validateRfqForm(values, window);
    if (!result.ok) {
      setErrors(result.errors);
      focusFirstError(result.errors);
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
      <TextField
        id="rfq-title"
        label={t("rfq.form.fields.title.label")}
        help={t("rfq.form.fields.title.help")}
        value={values.title}
        onChange={(event) => set("title", event.target.value)}
        error={errors.title ? t(errors.title) : undefined}
        maxLength={RFQ_TITLE_MAX}
        autoComplete="off"
        required
        disabled={pending}
      />
      <Field
        id="rfq-description"
        label={t("rfq.form.fields.description.label")}
        help={t("rfq.form.fields.description.help")}
        error={errors.description ? t(errors.description) : undefined}
      >
        {(control) => (
          <Textarea
            {...control}
            value={values.description}
            onChange={(event) => set("description", event.target.value)}
            maxLength={RFQ_DESCRIPTION_MAX}
            disabled={pending}
          />
        )}
      </Field>
      {/* A pair only from `md`: at 360 px two 156 px columns wrap one label and not the other. */}
      <div className="grid items-start gap-4 md:grid-cols-2">
        <TextField
          id="rfq-quantity"
          label={t("rfq.form.fields.quantity.label")}
          value={values.quantity}
          onChange={(event) => set("quantity", event.target.value)}
          error={errors.quantity ? t(errors.quantity) : undefined}
          inputMode="numeric"
          autoComplete="off"
          required
          disabled={pending}
        />
        <Field id="rfq-unit" label={t("rfq.form.fields.unit.label")} required>
          {(control) => (
            <Select
              value={values.unit}
              onValueChange={(value) => set("unit", value as RfqUnit)}
              disabled={pending}
            >
              <SelectTrigger {...control}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PRODUCT_UNITS.map((unit) => (
                  <SelectItem key={unit} value={unit}>
                    {t(`catalogue.units.${unit}`)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
      </div>
      {/* Full width: their help texts differ in length, so side by side the two controls did not line up. */}
      <TextField
        id="rfq-due"
        type="date"
        label={t("rfq.form.fields.quotesDueOn.label")}
        help={t("rfq.form.fields.quotesDueOn.help", { last: lastDay })}
        value={values.quotesDueOn}
        min={window.today}
        max={window.last}
        onChange={(event) => set("quotesDueOn", event.target.value)}
        error={errors.quotesDueOn ? t(errors.quotesDueOn) : undefined}
        required
        disabled={pending}
      />
      <Field
        id="rfq-location"
        label={t("rfq.form.fields.location.label")}
        help={t("rfq.form.fields.location.help")}
        error={
          errors.deliveryLocationId ? t(errors.deliveryLocationId) : undefined
        }
        required
      >
        {(control) => (
          <Select
            value={values.deliveryLocationId}
            onValueChange={(value) => set("deliveryLocationId", value)}
            disabled={pending || noLocations}
          >
            <SelectTrigger {...control}>
              <SelectValue
                placeholder={t("rfq.form.fields.location.placeholder")}
              />
            </SelectTrigger>
            <SelectContent>
              {locations.map((location) => (
                <SelectItem key={location.id} value={location.id}>
                  {location.label} · {location.city}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>

      <fieldset
        id="rfq-suppliers"
        // Focusable from code: a failed submit moves the focus to the first field with an error.
        tabIndex={-1}
        aria-describedby={
          errors.supplierOrgIds
            ? "rfq-suppliers-help rfq-suppliers-count rfq-suppliers-error"
            : "rfq-suppliers-help rfq-suppliers-count"
        }
        className="flex flex-col gap-1"
      >
        <legend className="text-sm font-medium">
          {t("rfq.form.fields.suppliers.legend")}{" "}
          <span className="font-normal text-muted-foreground">
            {t("common.requiredMark")}
          </span>
        </legend>
        <p id="rfq-suppliers-help" className="text-sm text-muted-foreground">
          {t("rfq.form.fields.suppliers.help", { max: RFQ_MAX_SUPPLIERS })}
        </p>
        {noSuppliers ? (
          <p id="rfq-no-suppliers" className="text-sm">
            {t("rfq.form.noSuppliers")}
          </p>
        ) : (
          <ul className="flex flex-col">
            {suppliers.map((supplier) => {
              const id = `rfq-supplier-${supplier.orgId}`;
              const checked = selected.includes(supplier.orgId);
              return (
                <li key={supplier.orgId}>
                  <label
                    htmlFor={id}
                    className="flex min-h-(--control-h) cursor-pointer items-center gap-3 py-1"
                  >
                    <Checkbox
                      id={id}
                      checked={checked}
                      // At the limit only a chosen one can change; the line below says why.
                      disabled={pending || (atLimit && !checked)}
                      aria-invalid={errors.supplierOrgIds ? true : undefined}
                      onCheckedChange={() =>
                        set(
                          "supplierOrgIds",
                          toggleSupplier(selected, supplier.orgId),
                        )
                      }
                    />
                    <span className="min-w-0">
                      <span className="block">{supplier.name}</span>
                      {supplier.hasActiveContract ? (
                        <span className="block text-sm text-muted-foreground">
                          {t("rfq.form.fields.suppliers.contract")}
                        </span>
                      ) : null}
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
        {/* Always there, so nothing moves when the first supplier is ticked. */}
        <p id="rfq-suppliers-count" aria-live="polite" className="text-sm">
          {t("rfq.form.fields.suppliers.count", {
            count: selected.length,
            max: RFQ_MAX_SUPPLIERS,
          })}
          {atLimit
            ? ` ${t("rfq.form.fields.suppliers.max", { max: RFQ_MAX_SUPPLIERS })}`
            : null}
        </p>
        <div aria-live="polite">
          {errors.supplierOrgIds ? (
            <p
              id="rfq-suppliers-error"
              className="flex items-start gap-1 text-sm text-negative-text"
            >
              <Icon icon={CircleAlert} size={16} className="mt-0.5" />
              {t(errors.supplierOrgIds)}
            </p>
          ) : null}
        </div>
      </fieldset>

      {noLocations ? (
        <p
          id="rfq-blocked"
          className="max-w-[70ch] rounded-md bg-attention-bg p-3 text-sm text-attention-text"
        >
          {t("rfq.form.noLocations")}{" "}
          {/* The note's own colour: green on the attention tint is not an allowed pair. */}
          <Link href={COMPANY_HREF} className={TEXT_LINK_QUIET}>
            {t("rfq.form.noLocationsLink")}
          </Link>
        </p>
      ) : null}
      {formError ? (
        <p
          role="alert"
          className="rounded-md bg-negative-bg p-3 text-sm text-negative-text"
        >
          {t(formError)}
        </p>
      ) : null}
      {/* SubmitButton cannot be switched off for a reason of the page's; the same button, written out. */}
      <Button
        type="submit"
        variant="primary"
        disabled={pending || blocked}
        aria-describedby={
          noLocations
            ? "rfq-blocked"
            : noSuppliers
              ? "rfq-no-suppliers"
              : undefined
        }
        className="w-full"
      >
        {pending ? (
          <>
            <span
              aria-hidden="true"
              className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent"
            />
            {t("rfq.form.submitting")}
          </>
        ) : (
          t("rfq.form.submit")
        )}
      </Button>
    </form>
  );
}
