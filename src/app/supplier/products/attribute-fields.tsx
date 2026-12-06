"use client";

/**
 * The attribute fields of the product form (D6-A2) — GENERATED from the category's attribute
 * definitions, never written per category (decision 10, rule 13):
 *
 *   number   text input with the decimal comma, the unit after it, the allowed range as help
 *   enum     Select with the definition's options (+ "Nije navedeno" to clear an optional one)
 *   boolean  Checkbox
 *   text     text input (max 200 characters)
 *
 * A `required` attribute is marked "obavezno za aktiviranje": the server asks for it only on an ACTIVE
 * product (a draft may be incomplete), and the form's validation follows the same rule.
 * A required BOOLEAN is marked the same way, with one more line: a checkbox always has an answer (not ticked is
 * "no"), so the marker must not read as "tick this to activate" (D16-A2).
 *
 * Values live in the parent's React Hook Form under `attributes.<key>`; this component only draws.
 */
import { useTranslations } from "next-intl";
import {
  Controller,
  type Control,
  type UseFormRegister,
} from "react-hook-form";
import { Field } from "@/components/domain/form/field";
import { TextField } from "@/components/domain/form/text-field";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { decimalInputText } from "@/lib/number-input";
import type { ProductFormValues } from "@/lib/products/product-form";
import type { AttributeDefinition } from "@/server/domain/attributes";

/** Radix Select has no empty item value; this one stands for "not given" and is stored as "". */
const NONE = "__none__";

export const attributeFieldId = (key: string) => `product-attr-${key}`;

export function AttributeFields({
  definitions,
  control,
  register,
  errorText,
  complete,
}: {
  definitions: readonly AttributeDefinition[];
  control: Control<ProductFormValues>;
  register: UseFormRegister<ProductFormValues>;
  /** The message of `attributes.<key>`, already translated; undefined = fine. */
  errorText: (key: string) => string | undefined;
  /** True for an active product: required attributes are really required now. */
  complete: boolean;
}) {
  const t = useTranslations("products.form.attributes");

  const label = (def: AttributeDefinition) =>
    def.required ? t("requiredLabel", { label: def.label }) : def.label;

  /** "Od 20 do 1500 l" — only what the definition limits. */
  const rangeHelp = (def: AttributeDefinition) => {
    const unit = def.unit ? ` ${def.unit}` : "";
    const min =
      def.minValue === null ? null : decimalInputText(Number(def.minValue));
    const max =
      def.maxValue === null ? null : decimalInputText(Number(def.maxValue));
    if (min !== null && max !== null) return t("range", { min, max, unit });
    if (min !== null) return t("min", { min, unit });
    if (max !== null) return t("max", { max, unit });
    return undefined;
  };

  return (
    <div className="grid items-start gap-4 md:grid-cols-2">
      {definitions.map((def) => {
        const id = attributeFieldId(def.key);
        const name = `attributes.${def.key}` as const;
        const required = def.required && complete;
        switch (def.type) {
          case "number":
            return (
              <TextField
                key={def.key}
                id={id}
                {...register(name)}
                label={label(def)}
                help={rangeHelp(def)}
                error={errorText(def.key)}
                inputMode="decimal"
                autoComplete="off"
                aria-required={required || undefined}
                // Room for the unit, which sits over the end of the control.
                className={def.unit ? "pr-14" : undefined}
                // The unit belongs to the field's description: a screen reader says it.
                aria-describedby={def.unit ? `${id}-unit` : undefined}
                trailing={
                  def.unit ? (
                    <span
                      id={`${id}-unit`}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground"
                    >
                      {def.unit}
                    </span>
                  ) : undefined
                }
              />
            );
          case "text":
            return (
              <TextField
                key={def.key}
                id={id}
                {...register(name)}
                label={label(def)}
                error={errorText(def.key)}
                autoComplete="off"
                maxLength={200}
                aria-required={required || undefined}
              />
            );
          case "enum":
            return (
              <Field
                key={def.key}
                id={id}
                label={label(def)}
                error={errorText(def.key)}
              >
                {(fieldProps) => (
                  <Controller
                    control={control}
                    name={name}
                    render={({ field }) => (
                      <Select
                        value={
                          typeof field.value === "string" && field.value
                            ? field.value
                            : NONE
                        }
                        onValueChange={(value) =>
                          field.onChange(value === NONE ? "" : value)
                        }
                        disabled={field.disabled}
                      >
                        <SelectTrigger
                          {...fieldProps}
                          ref={field.ref}
                          onBlur={field.onBlur}
                          aria-required={required || undefined}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value={NONE}>{t("notSet")}</SelectItem>
                          {(def.options ?? []).map((option) => (
                            <SelectItem key={option.value} value={option.value}>
                              {option.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                )}
              </Field>
            );
          case "boolean":
            return (
              <Controller
                key={def.key}
                control={control}
                name={name}
                render={({ field }) => (
                  // `md:mt-6` puts the box on the line of its neighbour's control, below that field's label.
                  <div className="flex flex-col gap-1 md:mt-6">
                    {/* The label wraps the box: the whole line is the (≥ 44 px) touch target. */}
                    <label className="flex min-h-(--control-h) items-center gap-3 text-sm font-medium">
                      <Checkbox
                        id={id}
                        checked={field.value === true}
                        onCheckedChange={(checked) =>
                          field.onChange(checked === true)
                        }
                        onBlur={field.onBlur}
                        ref={field.ref}
                        disabled={field.disabled}
                        aria-describedby={
                          def.required ? `${id}-help` : undefined
                        }
                      />
                      {label(def)}
                    </label>
                    {def.required ? (
                      <p
                        id={`${id}-help`}
                        className="text-sm text-muted-foreground"
                      >
                        {t("booleanHelp")}
                      </p>
                    ) : null}
                  </div>
                )}
              />
            );
        }
      })}
    </div>
  );
}
