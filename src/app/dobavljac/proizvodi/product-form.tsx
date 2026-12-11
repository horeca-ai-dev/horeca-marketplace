"use client";

/**
 * The product form — create and edit (D6-A2; matrix: product.create / .update, every supplier member).
 * A long form, so it has its own page (DESIGN.md: no modals for long forms).
 *
 * - Fields hold text; `validateProductForm` (src/lib/products/product-form.ts) turns it into the input
 *   and validates it with the SAME schemas as the server — the shared product schema and the attribute
 *   schema generated from the category's attribute definitions.
 * - The CATEGORY drives the attribute fields. Choosing one writes `?category=<id>` to the URL
 *   (replace, no scroll); the page — a Server Component — reads that category's definitions through the
 *   domain and passes them back as `category`. The form stays mounted, so nothing typed is lost; values
 *   of attributes the new category does not have are dropped (the server rejects unknown keys).
 *   Until the new definitions arrive the attribute area shows a skeleton and saving waits.
 * - Saving: create → a draft, then its edit page (images are added there); edit → stays, toast.
 * - A failed save: the summary on top takes focus and links to every marked field.
 * - AI suggestion (stretch S3, D17-A1; only with `ai`): attribute-suggestion.tsx. It writes `?ai=<id>` next
 *   to `category` and re-reads the page while it waits — the form stays mounted through that too. A new
 *   category drops `ai` with the rest of the query: a suggestion belongs to one category.
 *
 * `readOnly`: an archived product, or a suspended supplier — fields are shown disabled with the reason.
 */
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  Controller,
  useForm,
  useWatch,
  type FieldError,
  type FieldErrors,
  type Resolver,
} from "react-hook-form";
import {
  ErrorSummary,
  useErrorSummary,
} from "@/components/domain/form/error-summary";
import { Field } from "@/components/domain/form/field";
import { SubmitButton } from "@/components/domain/form/submit-button";
import { TextField } from "@/components/domain/form/text-field";
import { TEXT_LINK } from "@/components/domain/text-link";
import { notify } from "@/components/domain/toaster";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { loadPage } from "@/lib/auth/load-page";
import { formatNumber } from "@/lib/format";
import {
  mapProductActionError,
  type ProductFormErrorKey,
} from "@/lib/products/form-errors";
import {
  attributeFormValues,
  validateProductForm,
  VAT_RATE_OPTIONS_BPS,
  type FieldMessage,
  type FieldMessages,
  type ProductFormContext,
  type ProductFormValues,
} from "@/lib/products/product-form";
import {
  PRODUCT_UNITS,
  type CreateProductInput,
  type UpdateProductInput,
} from "@/lib/schemas/product";
import {
  createProductAction,
  updateProductAction,
} from "@/server/actions/products";
import type { AttributeDefinition } from "@/server/domain/attributes";
import { AI_SUGGESTION_PARAM } from "@/lib/products/attribute-suggestion";
import { attributeFieldId, AttributeFields } from "./attribute-fields";
import {
  SuggestionControls,
  SuggestionRowView,
  SuggestionSummary,
  useAttributeSuggestion,
  type ProductFormAi,
} from "./attribute-suggestion";
import { CATEGORY_PARAM, editProductHref, productPricesHref } from "./hrefs";

const PRODUCTS_HREF = "/dobavljac/proizvodi";

/** The fixed fields, in the order they appear (the error summary lists them in this order). */
const BASE_FIELDS = [
  "sku",
  "name",
  "description",
  "brand",
  "gtin",
  "mpn",
  "unit",
  "minOrderQty",
  "orderStep",
  "price",
  "vatRateBps",
  "categoryId",
] as const;
type BaseField = (typeof BASE_FIELDS)[number];

const fieldId = (name: BaseField) => `product-${name}`;

export type ProductFormCategory = {
  id: string;
  definitions: AttributeDefinition[];
};

export type ProductFormProps = {
  /** `productId` is the product being edited; without it the form creates one. */
  productId?: string;
  /** True for an active product: its required attributes must stay filled. */
  complete: boolean;
  readOnly: "archived" | "suspended" | null;
  /** Leaf categories a product may be put on. */
  categories: { id: string; label: string }[];
  /** The category the server read the attribute definitions for; null = none chosen (or it is gone). */
  category: ProductFormCategory | null;
  /** The product's saved category is no longer offered: the user must choose another. */
  categoryGone?: boolean;
  /** AI attribute suggestions; null / missing = off (`AI_ENABLED`), or the form is read-only: no AI button. */
  ai?: ProductFormAi | null;
  initial: ProductFormValues;
};

/** FieldMessages ("attributes.x" paths) → React Hook Form's nested errors, with the texts. */
function toFormErrors(
  messages: FieldMessages,
  text: (message: FieldMessage) => string,
): FieldErrors<ProductFormValues> {
  const errors: Record<string, unknown> = {};
  const attributes: Record<string, FieldError> = {};
  for (const [path, message] of Object.entries(messages)) {
    const error: FieldError = { type: "validate", message: text(message) };
    if (path.startsWith("attributes.")) {
      attributes[path.slice("attributes.".length)] = error;
    } else errors[path] = error;
  }
  if (Object.keys(attributes).length > 0) errors.attributes = attributes;
  return errors as FieldErrors<ProductFormValues>;
}

export function ProductForm({
  productId,
  complete,
  readOnly,
  categories,
  category,
  categoryGone = false,
  ai = null,
  initial,
}: ProductFormProps) {
  const t = useTranslations();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // What the form itself wrote into the URL: the chosen category and the AI suggestion's id.
  const hasFormParams =
    searchParams.has(CATEGORY_PARAM) || searchParams.has(AI_SUGGESTION_PARAM);
  const mode = productId ? "edit" : "create";

  const text = useCallback(
    (message: FieldMessage) => t(message.key, message.values),
    [t],
  );
  // The one validation, for blur and for submit. `context` is read on every run, so it always sees
  // the attribute definitions of the category on screen.
  const resolver = useCallback<Resolver<ProductFormValues, ProductFormContext>>(
    (values, context) => {
      const result = validateProductForm(values, context!);
      return result.ok
        ? { values, errors: {} }
        : { values: {}, errors: toFormErrors(result.errors, text) };
    },
    [text],
  );
  const definitions = (category?.definitions ?? []).filter((d) => d.isActive);
  const {
    register,
    control,
    handleSubmit,
    getValues,
    setValue,
    setFocus,
    setError,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<ProductFormValues, ProductFormContext>({
    resolver,
    context: { mode, complete, definitions },
    mode: "onBlur",
    shouldFocusError: false,
    defaultValues: initial,
    disabled: readOnly !== null,
  });
  const { focusRequest, focus: focusSummary } = useErrorSummary();
  const [formError, setFormError] = useState<ProductFormErrorKey | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [loadingCategory, startCategoryLoad] = useTransition();
  const busy = useRef(false);

  // New definitions arrived (the category changed): redraw the attribute values for them — shared keys
  // keep what was typed, the rest is dropped.
  const drawnFor = useRef(category?.id);
  useEffect(() => {
    if (drawnFor.current === category?.id) return;
    drawnFor.current = category?.id;
    setValue(
      "attributes",
      attributeFormValues(category?.definitions ?? [], getValues("attributes")),
    );
  }, [category, getValues, setValue]);

  const chosenCategoryId = useWatch({ control, name: "categoryId" });
  // The attribute fields on screen belong to the chosen category only once the server has answered.
  const attributesReady =
    !loadingCategory && (category?.id ?? "") === chosenCategoryId;

  const suggestion = useAttributeSuggestion({
    suggestion: ai?.suggestion ?? null,
    definitions,
    getValues,
    setValue,
    setFocus,
  });
  const suggestionRows = new Map(suggestion.rows.map((row) => [row.key, row]));

  function chooseCategory(id: string) {
    setValue("categoryId", id, { shouldDirty: true, shouldValidate: true });
    startCategoryLoad(() => {
      router.replace(
        `${pathname}?${new URLSearchParams({ [CATEGORY_PARAM]: id })}`,
        { scroll: false },
      );
    });
  }

  const baseError = (name: BaseField) => errors[name]?.message;
  const attributeError = (key: string) => errors.attributes?.[key]?.message;
  const bind = (name: BaseField) => ({
    id: fieldId(name),
    error: baseError(name),
    ...register(name),
  });

  const summaryItems = [
    ...BASE_FIELDS.flatMap((name) => {
      const message = baseError(name);
      return message
        ? [
            {
              id: fieldId(name),
              text: t("products.form.summaryItem", {
                label: t(`products.form.fields.${name}.label`),
                message,
              }),
            },
          ]
        : [];
    }),
    ...definitions.flatMap((def) => {
      const message = attributeError(def.key);
      return message
        ? [
            {
              id: attributeFieldId(def.key),
              text: t("products.form.summaryItem", {
                label: def.label,
                message,
              }),
            },
          ]
        : [];
    }),
  ];

  function fail(key: ProductFormErrorKey | null) {
    busy.current = false;
    setFormError(key);
    focusSummary();
  }

  async function onValid(values: ProductFormValues) {
    if (busy.current || !attributesReady) return;
    busy.current = true;
    setFormError(null);

    // The resolver has just accepted these values; this builds the typed input from them.
    const checked = validateProductForm(values, {
      mode,
      complete,
      definitions,
    });
    if (!checked.ok) return fail("products.form.errors.form.validation");

    const result = await (
      productId
        ? updateProductAction({
            productId,
            product: checked.input as UpdateProductInput,
          })
        : createProductAction(checked.input as CreateProductInput)
    ).catch(() => undefined);

    if (result?.data) {
      if (!productId) {
        notify.success(t("products.form.created", { name: values.name }));
        // Stay pending until the edit page (where the images are) has replaced this one.
        setLeaving(true);
        router.push(editProductHref(result.data.id));
        return;
      }
      busy.current = false;
      notify.success(t("products.form.updated", { name: values.name }));
      reset(values);
      // The saved category is the product's now, and a suggestion was for the form before this save: the URL
      // no longer needs to carry either.
      if (hasFormParams) router.replace(pathname, { scroll: false });
      else router.refresh();
      return;
    }

    const failure = mapProductActionError(result);
    if (failure.kind === "unauthenticated") {
      setLeaving(true);
      loadPage("/prijava");
      return;
    }
    for (const [path, message] of Object.entries(failure.fields)) {
      const known =
        (BASE_FIELDS as readonly string[]).includes(path) ||
        definitions.some((def) => `attributes.${def.key}` === path);
      if (known) {
        setError(path as BaseField | `attributes.${string}`, {
          type: "server",
          message: text(message),
        });
      }
    }
    fail(failure.formKey);
  }

  const pending = isSubmitting || leaving;
  const optional = (label: string) => t("products.form.optional", { label });

  return (
    <form
      // No JS yet (slow or failed bundle): a native submit must never put fields in the URL.
      method="post"
      noValidate
      onSubmit={(event) =>
        void handleSubmit(onValid, () => {
          setFormError(null);
          focusSummary();
        })(event)
      }
      className="flex max-w-3xl flex-col gap-8"
    >
      {readOnly ? (
        <p
          role="status"
          className="max-w-[70ch] rounded-md bg-attention-bg p-3 text-sm text-attention-text"
        >
          {readOnly === "archived"
            ? t("products.form.archivedNote")
            : t("products.suspended")}
        </p>
      ) : null}
      <ErrorSummary
        focusRequest={focusRequest}
        title={t("auth.errors.summaryTitle")}
        message={formError ? t(formError) : undefined}
        items={summaryItems}
      />

      <section aria-labelledby="product-basic" className="flex flex-col gap-4">
        <h2 id="product-basic" className="text-xl">
          {t("products.form.sections.basic")}
        </h2>
        <div className="grid items-start gap-4 md:grid-cols-2">
          <TextField
            {...bind("sku")}
            label={t("products.form.fields.sku.label")}
            help={
              productId
                ? t("products.form.fields.sku.locked")
                : t("products.form.fields.sku.help")
            }
            // The SKU is the key of CSV upserts and is copied into order lines: it never changes.
            readOnly={Boolean(productId)}
            autoComplete="off"
            spellCheck={false}
            maxLength={64}
            required
          />
          <TextField
            {...bind("name")}
            label={t("products.form.fields.name.label")}
            autoComplete="off"
            required
          />
        </div>
        <Field
          id={fieldId("description")}
          label={optional(t("products.form.fields.description.label"))}
          error={baseError("description")}
        >
          {(control) => (
            <Textarea {...control} {...register("description")} rows={5} />
          )}
        </Field>
        <div className="grid items-start gap-4 md:grid-cols-2">
          <TextField
            {...bind("brand")}
            label={optional(t("products.form.fields.brand.label"))}
            autoComplete="off"
          />
          <TextField
            {...bind("mpn")}
            label={optional(t("products.form.fields.mpn.label"))}
            autoComplete="off"
            spellCheck={false}
          />
          <TextField
            {...bind("gtin")}
            label={optional(t("products.form.fields.gtin.label"))}
            help={t("products.form.fields.gtin.help")}
            inputMode="numeric"
            autoComplete="off"
            spellCheck={false}
          />
        </div>
      </section>

      <section
        aria-labelledby="product-ordering"
        className="flex flex-col gap-4"
      >
        <h2 id="product-ordering" className="text-xl">
          {t("products.form.sections.ordering")}
        </h2>
        <div className="grid items-start gap-4 md:grid-cols-2">
          <Field
            id={fieldId("unit")}
            label={t("products.form.fields.unit.label")}
            error={baseError("unit")}
            required
          >
            {(fieldProps) => (
              <Controller
                control={control}
                name="unit"
                render={({ field }) => (
                  <Select
                    value={field.value}
                    onValueChange={field.onChange}
                    disabled={field.disabled}
                  >
                    <SelectTrigger
                      {...fieldProps}
                      ref={field.ref}
                      onBlur={field.onBlur}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PRODUCT_UNITS.map((unit) => (
                        <SelectItem key={unit} value={unit}>
                          {t(`products.form.units.${unit}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            )}
          </Field>
          <div className="hidden md:block" />
          <TextField
            {...bind("minOrderQty")}
            label={t("products.form.fields.minOrderQty.label")}
            help={t("products.form.fields.minOrderQty.help")}
            inputMode="numeric"
            autoComplete="off"
            required
          />
          <TextField
            {...bind("orderStep")}
            label={t("products.form.fields.orderStep.label")}
            help={t("products.form.fields.orderStep.help")}
            inputMode="numeric"
            autoComplete="off"
            required
          />
        </div>
      </section>

      <section aria-labelledby="product-price" className="flex flex-col gap-4">
        <h2 id="product-price" className="text-xl">
          {t("products.form.sections.price")}
        </h2>
        <div className="grid items-start gap-4 md:grid-cols-2">
          <TextField
            {...bind("price")}
            label={t("products.form.fields.price.label")}
            help={t("products.form.fields.price.help")}
            inputMode="decimal"
            autoComplete="off"
            required
            // Room for the currency, which sits over the end of the control. It is part of the field's
            // description, so a screen reader says it (aria-describedby reads hidden text too).
            className="pr-10"
            aria-describedby={`${fieldId("price")}-unit`}
            trailing={
              <span
                id={`${fieldId("price")}-unit`}
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground"
              >
                €
              </span>
            }
          />
          <Field
            id={fieldId("vatRateBps")}
            label={t("products.form.fields.vatRateBps.label")}
            help={t("products.form.fields.vatRateBps.help")}
            error={baseError("vatRateBps")}
            required
          >
            {(fieldProps) => (
              <Controller
                control={control}
                name="vatRateBps"
                render={({ field }) => (
                  <Select
                    value={field.value}
                    onValueChange={field.onChange}
                    disabled={field.disabled}
                  >
                    <SelectTrigger
                      {...fieldProps}
                      ref={field.ref}
                      onBlur={field.onBlur}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {VAT_RATE_OPTIONS_BPS.map((bps) => (
                        <SelectItem key={bps} value={String(bps)}>
                          {t("products.form.vatOption", {
                            rate: formatNumber(bps / 100),
                          })}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            )}
          </Field>
        </div>
        {productId ? (
          // Volume tiers and buyer prices have their own page (stretch S1): this form has the one green button.
          // Following the link would drop what was typed here, so with unsaved changes it is plain text with
          // the reason under it (D19-A1); saving resets the form and brings the link back. The reason's line
          // is always there, so nothing moves.
          <div className="text-sm">
            {isDirty ? (
              <p className="text-muted-foreground">
                {t("products.form.pricesLink")}
              </p>
            ) : (
              <p>
                <Link href={productPricesHref(productId)} className={TEXT_LINK}>
                  {t("products.form.pricesLink")}
                </Link>
              </p>
            )}
            <p role="status" className="min-h-5 text-muted-foreground">
              {isDirty ? t("products.form.pricesLinkUnsaved") : null}
            </p>
          </div>
        ) : null}
      </section>

      <section
        aria-labelledby="product-category"
        className="flex flex-col gap-4"
      >
        <h2 id="product-category" className="text-xl">
          {t("products.form.sections.category")}
        </h2>
        <Field
          id={fieldId("categoryId")}
          label={t("products.form.fields.categoryId.label")}
          help={
            categoryGone && !chosenCategoryId
              ? t("products.form.categoryGone")
              : t("products.form.fields.categoryId.help")
          }
          error={baseError("categoryId")}
          required
        >
          {(fieldProps) => (
            <Controller
              control={control}
              name="categoryId"
              render={({ field }) => (
                <Select
                  // "" would be an item value Radix does not allow; undefined shows the placeholder.
                  value={field.value || undefined}
                  onValueChange={chooseCategory}
                  disabled={field.disabled}
                >
                  <SelectTrigger
                    {...fieldProps}
                    ref={field.ref}
                    onBlur={field.onBlur}
                  >
                    <SelectValue
                      placeholder={t(
                        "products.form.fields.categoryId.placeholder",
                      )}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {categories.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            />
          )}
        </Field>

        <h3 id="product-attributes" className="mt-2 text-base font-semibold">
          {t("products.form.attributes.heading")}
        </h3>
        {ai && readOnly === null ? (
          <SuggestionControls
            ai={suggestion}
            control={control}
            categoryReady={Boolean(chosenCategoryId) && attributesReady}
            attributeCount={definitions.length}
          />
        ) : null}
        {/* Announces "loading" and the arrival of the new fields to a screen reader. */}
        <div aria-live="polite" aria-busy={loadingCategory}>
          {!chosenCategoryId ? (
            <p className="text-sm text-muted-foreground">
              {t("products.form.attributes.choose")}
            </p>
          ) : !loadingCategory && !attributesReady ? (
            // The server did not draw this category: it was deactivated after the page loaded.
            <p className="text-sm text-negative-text">
              {t("products.form.errors.categoryId.unavailable")}
            </p>
          ) : !attributesReady ? (
            <div className="grid gap-4 md:grid-cols-2">
              <span className="sr-only">
                {t("products.form.attributes.loading")}
              </span>
              {Array.from({ length: 4 }, (_, i) => (
                <div key={i} className="flex flex-col gap-1">
                  <Skeleton className="h-5 w-32" />
                  <Skeleton className="h-(--control-h) w-full" />
                </div>
              ))}
            </div>
          ) : definitions.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("products.form.attributes.none")}
            </p>
          ) : (
            <div className="flex flex-col gap-4">
              {definitions.some((def) => def.required) ? (
                <p className="max-w-[70ch] text-sm text-muted-foreground">
                  {complete
                    ? t("products.form.attributes.activeNote")
                    : t("products.form.attributes.draftNote")}
                </p>
              ) : null}
              <SuggestionSummary ai={suggestion} />
              <AttributeFields
                definitions={definitions}
                control={control}
                register={register}
                errorText={attributeError}
                complete={complete}
                after={(def) => {
                  const row = suggestionRows.get(def.key);
                  return row ? (
                    <SuggestionRowView
                      ai={suggestion}
                      row={row}
                      control={control}
                    />
                  ) : null;
                }}
              />
            </div>
          )}
        </div>
      </section>

      {/* The save bar stays in view while the long form scrolls. In the page flow: no shadow. */}
      <div className="sticky bottom-0 flex flex-wrap items-center gap-2 border-t border-border bg-background py-3">
        {readOnly ? (
          <Button asChild variant="secondary">
            <Link href={PRODUCTS_HREF}>{t("products.form.back")}</Link>
          </Button>
        ) : (
          <>
            <div className="w-full md:w-56">
              <SubmitButton
                pending={pending}
                label={
                  productId
                    ? t("products.form.submitEdit")
                    : t("products.form.submitCreate")
                }
                pendingLabel={t("products.saving")}
              />
            </div>
            {pending ? (
              <Button variant="secondary" disabled className="w-full md:w-auto">
                {t("products.form.cancel")}
              </Button>
            ) : (
              <Button asChild variant="secondary" className="w-full md:w-auto">
                <Link href={PRODUCTS_HREF}>{t("products.form.cancel")}</Link>
              </Button>
            )}
            {loadingCategory ? (
              <p className="text-sm text-muted-foreground">
                {t("products.form.attributes.wait")}
              </p>
            ) : null}
          </>
        )}
      </div>
    </form>
  );
}
