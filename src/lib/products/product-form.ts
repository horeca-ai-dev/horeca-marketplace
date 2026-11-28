/**
 * The product form's data (D6-A2): what the fields hold, how that becomes the input of
 * createProduct / updateProduct, and what to tell the user about a field that is wrong. Pure — no React.
 *
 * A form field holds TEXT ("489,00", "12,5"); the schemas want cents and numbers. `validateProductForm`
 * converts, then validates with the SAME schemas as the server: the shared product schema
 * (src/lib/schemas/product.ts) and the attribute schema generated from the category's attribute
 * definitions (src/server/domain/attributes.ts — pure Zod, safe to load in the browser).
 *
 * Messages are catalogue KEYS, never Zod's or the server's English text.
 *
 * Attributes follow the category: `attributeFormValues` keeps only the keys the category defines, so
 * after a category change a value typed for a shared (inherited) attribute survives and everything
 * else is dropped — the server rejects unknown keys.
 */
import type { z } from "zod";
import {
  decimalInputText,
  moneyInputText,
  parseDecimalInput,
  parseMoneyInput,
} from "@/lib/number-input";
import {
  createProductSchema,
  PRODUCT_UNITS,
  updateProductSchema,
  type CreateProductInput,
  type UpdateProductInput,
} from "@/lib/schemas/product";
import {
  attributeValuesSchema,
  type AttributeDefinition,
  type AttributeValues,
} from "@/server/domain/attributes";

/**
 * The VAT rates offered (CLAUDE.md rule 7; `settings.vat_rates_bps`). The domain has no reader for that
 * setting yet, so the list is repeated here; the server checks the chosen rate against the setting.
 */
export const VAT_RATE_OPTIONS_BPS = [2100, 1500, 700, 0] as const;

export type AttributeFieldValue = string | boolean;

/** Everything is text, except boolean attributes (a checkbox). */
export type ProductFormValues = {
  sku: string;
  name: string;
  description: string;
  brand: string;
  gtin: string;
  mpn: string;
  unit: string;
  minOrderQty: string;
  orderStep: string;
  price: string;
  vatRateBps: string;
  categoryId: string;
  attributes: Record<string, AttributeFieldValue>;
};

export type ProductFieldErrorKey =
  | `products.form.errors.${
      | "sku.required"
      | "sku.invalid"
      | "name.required"
      | "name.tooLong"
      | "description.tooLong"
      | "brand.tooLong"
      | "mpn.tooLong"
      | "gtin.invalid"
      | "unit.required"
      | "quantity.invalid"
      | "minOrderQty.multiple"
      | "price.required"
      | "price.invalid"
      | "price.range"
      | "vatRateBps.required"
      | "categoryId.required"
      | "categoryId.unavailable"
      | "field.invalid"}`
  | `products.form.errors.attribute.${
      | "required"
      | "number"
      | "min"
      | "max"
      | "choose"
      | "textLength"
      | "invalid"}`
  | "errors.conflict.reason.SKU_TAKEN";

/** A catalogue key and its values ({min}, {max}, {unit}). */
export type FieldMessage = {
  key: ProductFieldErrorKey;
  values?: Record<string, string | number>;
};

/** Keyed by the form's field path: "name", "price", "attributes.capacity_l". */
export type FieldMessages = Record<string, FieldMessage>;

export const attributePath = (key: string) => `attributes.${key}`;

// ───────────────────────── values ─────────────────────────

/**
 * The attribute fields of a category, filled from `source` — stored values (typed) or what the form holds
 * now (text). Only the category's ACTIVE definitions get a field; any other key is left out.
 */
export function attributeFormValues(
  definitions: readonly AttributeDefinition[],
  source: Record<string, string | number | boolean>,
): Record<string, AttributeFieldValue> {
  const values: Record<string, AttributeFieldValue> = {};
  for (const def of definitions) {
    if (!def.isActive) continue;
    const value = source[def.key];
    switch (def.type) {
      case "boolean":
        values[def.key] = value === true;
        break;
      case "number":
        values[def.key] =
          typeof value === "number"
            ? decimalInputText(value)
            : typeof value === "string"
              ? value
              : "";
        break;
      case "enum":
        values[def.key] =
          typeof value === "string" &&
          (def.options ?? []).some((o) => o.value === value)
            ? value
            : "";
        break;
      case "text":
        values[def.key] = typeof value === "string" ? value : "";
        break;
    }
  }
  return values;
}

export function emptyProductForm(
  categoryId: string,
  definitions: readonly AttributeDefinition[],
): ProductFormValues {
  return {
    sku: "",
    name: "",
    description: "",
    brand: "",
    gtin: "",
    mpn: "",
    unit: "piece",
    minOrderQty: "1",
    orderStep: "1",
    price: "",
    vatRateBps: String(VAT_RATE_OPTIONS_BPS[0]),
    categoryId,
    attributes: attributeFormValues(definitions, {}),
  };
}

/** The stored product as the form shows it. `categoryId` is the category the form is drawn for. */
export type StoredProduct = {
  sku: string;
  name: string;
  description: string | null;
  brand: string | null;
  gtin: string | null;
  mpn: string | null;
  unit: string;
  minOrderQty: number;
  orderStep: number;
  basePriceCents: number | bigint;
  vatRateBps: number;
  attributes: AttributeValues;
};

export function productFormValues(
  product: StoredProduct,
  categoryId: string,
  definitions: readonly AttributeDefinition[],
): ProductFormValues {
  return {
    sku: product.sku,
    name: product.name,
    description: product.description ?? "",
    brand: product.brand ?? "",
    gtin: product.gtin ?? "",
    mpn: product.mpn ?? "",
    unit: product.unit,
    minOrderQty: String(product.minOrderQty),
    orderStep: String(product.orderStep),
    price: moneyInputText(product.basePriceCents),
    vatRateBps: String(product.vatRateBps),
    categoryId,
    attributes: attributeFormValues(definitions, product.attributes),
  };
}

// ───────────────────────── validation ─────────────────────────

export type ProductFormContext = {
  mode: "create" | "edit";
  /** True for an ACTIVE product: required attributes must be filled (a draft may be incomplete). */
  complete: boolean;
  definitions: readonly AttributeDefinition[];
};

export type ProductFormResult =
  | { ok: true; input: CreateProductInput | UpdateProductInput }
  | { ok: false; errors: FieldMessages };

const isBlank = (text: string) => text.trim() === "";

/** A whole number written with digits only; anything else is NaN, which the schema then rejects. */
const wholeNumber = (text: string) =>
  /^\d+$/.test(text.trim()) ? Number(text.trim()) : Number.NaN;

/** Schema path → form field ("basePriceCents" is the "price" field). */
const formField = (path: string) =>
  path === "basePriceCents" ? "price" : path;

/** The one message of a base field the shared schema rejected. */
function baseFieldMessage(
  field: string,
  values: ProductFormValues,
  issue: z.core.$ZodIssue,
): FieldMessage {
  const key = (k: ProductFieldErrorKey): FieldMessage => ({ key: k });
  switch (field) {
    case "sku":
      return key(
        isBlank(values.sku)
          ? "products.form.errors.sku.required"
          : "products.form.errors.sku.invalid",
      );
    case "name":
      return key(
        isBlank(values.name)
          ? "products.form.errors.name.required"
          : "products.form.errors.name.tooLong",
      );
    case "description":
      return key("products.form.errors.description.tooLong");
    case "brand":
      return key("products.form.errors.brand.tooLong");
    case "mpn":
      return key("products.form.errors.mpn.tooLong");
    case "gtin":
      return key("products.form.errors.gtin.invalid");
    case "unit":
      return key("products.form.errors.unit.required");
    case "minOrderQty":
      // `custom` is the schema's own rule: the minimum is a multiple of the step.
      return key(
        issue.code === "custom"
          ? "products.form.errors.minOrderQty.multiple"
          : "products.form.errors.quantity.invalid",
      );
    case "orderStep":
      return key("products.form.errors.quantity.invalid");
    case "price":
      return key("products.form.errors.price.range");
    case "vatRateBps":
      return key("products.form.errors.vatRateBps.required");
    case "categoryId":
      return key("products.form.errors.categoryId.required");
    default:
      return key("products.form.errors.field.invalid");
  }
}

const unitSuffix = (def: AttributeDefinition) =>
  def.unit ? ` ${def.unit}` : "";

/** The one message of an attribute the generated schema rejected. */
function attributeMessage(
  def: AttributeDefinition | undefined,
  issue: z.core.$ZodIssue,
): FieldMessage {
  const key = (
    k: Extract<
      ProductFieldErrorKey,
      `products.form.errors.attribute.${string}`
    >,
    values?: FieldMessage["values"],
  ): FieldMessage => (values ? { key: k, values } : { key: k });
  if (!def) return key("products.form.errors.attribute.invalid");
  switch (issue.code) {
    // The form leaves an empty field out, so a wrong type here means "missing".
    case "invalid_type":
      return key("products.form.errors.attribute.required");
    case "too_small":
      return def.type === "number"
        ? key("products.form.errors.attribute.min", {
            min: decimalInputText(Number(def.minValue)),
            unit: unitSuffix(def),
          })
        : key("products.form.errors.attribute.required");
    case "too_big":
      return def.type === "number"
        ? key("products.form.errors.attribute.max", {
            max: decimalInputText(Number(def.maxValue)),
            unit: unitSuffix(def),
          })
        : key("products.form.errors.attribute.textLength");
    case "invalid_value":
      return key("products.form.errors.attribute.choose");
    default:
      return key("products.form.errors.attribute.invalid");
  }
}

/**
 * Text → typed input → the server's schemas. The first problem of a field wins: a price that is not a
 * number says so, and is not also reported as "out of range".
 */
export function validateProductForm(
  values: ProductFormValues,
  context: ProductFormContext,
): ProductFormResult {
  const errors: FieldMessages = {};
  const add = (field: string, message: FieldMessage) => {
    errors[field] ??= message;
  };

  // 1. What only the form knows: text that is not a number at all.
  const basePriceCents = parseMoneyInput(values.price);
  if (basePriceCents === null) {
    add("price", {
      key: isBlank(values.price)
        ? "products.form.errors.price.required"
        : "products.form.errors.price.invalid",
    });
  }
  const vatRateBps = (VAT_RATE_OPTIONS_BPS as readonly number[]).includes(
    Number(values.vatRateBps),
  )
    ? Number(values.vatRateBps)
    : Number.NaN;
  if (!(PRODUCT_UNITS as readonly string[]).includes(values.unit)) {
    add("unit", { key: "products.form.errors.unit.required" });
  }

  const definitions = context.definitions.filter((def) => def.isActive);
  const attributes: AttributeValues = {};
  for (const def of definitions) {
    const raw = values.attributes[def.key];
    if (def.type === "boolean") {
      attributes[def.key] = raw === true;
      continue;
    }
    // An empty field is "not given" — left out, so an optional attribute stays optional.
    if (typeof raw !== "string" || isBlank(raw)) continue;
    if (def.type === "number") {
      const parsed = parseDecimalInput(raw);
      if (parsed === null) {
        add(attributePath(def.key), {
          key: "products.form.errors.attribute.number",
        });
      } else attributes[def.key] = parsed;
    } else attributes[def.key] = raw.trim();
  }

  // 2. The shared product schema — the one the action and the domain parse with.
  const candidate = {
    ...(context.mode === "create" ? { sku: values.sku } : {}),
    categoryId: values.categoryId,
    name: values.name,
    description: values.description,
    brand: values.brand,
    gtin: values.gtin,
    mpn: values.mpn,
    unit: values.unit,
    minOrderQty: wholeNumber(values.minOrderQty),
    orderStep: wholeNumber(values.orderStep),
    basePriceCents: basePriceCents ?? Number.NaN,
    vatRateBps,
    attributes,
  };
  const schema =
    context.mode === "create" ? createProductSchema : updateProductSchema;
  const base = schema.safeParse(candidate);
  if (!base.success) {
    for (const issue of base.error.issues) {
      const field = formField(String(issue.path[0] ?? ""));
      if (field === "attributes") continue; // step 3 says it better
      add(field, baseFieldMessage(field, values, issue));
    }
  }

  // 3. The schema generated from the category's attribute definitions.
  const generated = attributeValuesSchema(definitions, {
    complete: context.complete,
  }).safeParse(attributes);
  if (!generated.success) {
    for (const issue of generated.error.issues) {
      const key = String(issue.path[0] ?? "");
      add(
        attributePath(key),
        attributeMessage(
          definitions.find((def) => def.key === key),
          issue,
        ),
      );
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return {
    ok: true,
    input: candidate as CreateProductInput | UpdateProductInput,
  };
}
