import { describe, expect, it } from "vitest";
import messages from "../../../messages/sr-Latn-ME.json";
import {
  createProductSchema,
  updateProductSchema,
} from "@/lib/schemas/product";
import {
  attributeValuesSchema,
  type AttributeDefinition,
} from "@/server/domain/attributes";
import { mapProductActionError } from "./form-errors";
import {
  attributeFormValues,
  emptyProductForm,
  productFormValues,
  validateProductForm,
  type FieldMessages,
  type ProductFormValues,
} from "./product-form";

const CATEGORY = "33333333-3333-4333-8333-333333333333";

const def = (over: Partial<AttributeDefinition>): AttributeDefinition => ({
  key: "capacity_l",
  label: "Zapremina",
  type: "number",
  unit: "l",
  required: false,
  options: null,
  minValue: null,
  maxValue: null,
  isActive: true,
  ...over,
});

const DEFINITIONS: AttributeDefinition[] = [
  def({ key: "capacity_l", required: true, minValue: "20", maxValue: "1500" }),
  def({
    key: "material",
    type: "enum",
    unit: null,
    options: [
      { value: "stainless_steel", label: "Nerđajući čelik" },
      { value: "plastic", label: "Plastika" },
    ],
  }),
  def({ key: "has_lock", type: "boolean", unit: null }),
  def({ key: "note", type: "text", unit: null }),
  def({ key: "old_attr", type: "number", isActive: false }),
];

const valid = (over: Partial<ProductFormValues> = {}): ProductFormValues => ({
  ...emptyProductForm(CATEGORY, DEFINITIONS),
  sku: "FR-100",
  name: "Frižider 100",
  price: "1.234,56",
  ...over,
});

const create = (values: ProductFormValues, complete = false) =>
  validateProductForm(values, {
    mode: "create",
    complete,
    definitions: DEFINITIONS,
  });

const errorsOf = (values: ProductFormValues, complete = false) => {
  const result = create(values, complete);
  if (result.ok) throw new Error("expected the form to be invalid");
  return Object.fromEntries(
    Object.entries(result.errors).map(([field, m]) => [field, m.key]),
  );
};

/** Looks a key up in the catalogue: "a.b.c" → messages.a.b.c. */
const text = (key: string): unknown =>
  key
    .split(".")
    .reduce<unknown>(
      (node, part) => (node as Record<string, unknown> | undefined)?.[part],
      messages,
    );

describe("attributeFormValues", () => {
  it("draws one field per active definition, empty by default", () => {
    expect(attributeFormValues(DEFINITIONS, {})).toEqual({
      capacity_l: "",
      material: "",
      has_lock: false,
      note: "",
    });
  });

  it("shows stored values as the user would type them", () => {
    expect(
      attributeFormValues(DEFINITIONS, {
        capacity_l: 12.5,
        material: "plastic",
        has_lock: true,
        note: "sa policama",
        old_attr: 3, // inactive: no field (the server keeps its stored value)
      }),
    ).toEqual({
      capacity_l: "12,5",
      material: "plastic",
      has_lock: true,
      note: "sa policama",
    });
  });

  it("category change: keeps shared keys, drops the rest and options the new category lacks", () => {
    const other = [
      def({ key: "capacity_l" }),
      def({
        key: "material",
        type: "enum",
        unit: null,
        options: [{ value: "wood", label: "Drvo" }],
      }),
      def({ key: "power_w", unit: "W" }),
    ];
    expect(
      attributeFormValues(other, {
        capacity_l: "250",
        material: "plastic",
        has_lock: true,
        note: "x",
      }),
    ).toEqual({ capacity_l: "250", material: "", power_w: "" });
  });
});

describe("productFormValues", () => {
  it("turns a stored product into field text", () => {
    expect(
      productFormValues(
        {
          sku: "FR-100",
          name: "Frižider",
          description: null,
          brand: "Gorenje",
          gtin: null,
          mpn: null,
          unit: "piece",
          minOrderQty: 2,
          orderStep: 2,
          basePriceCents: 48900,
          vatRateBps: 2100,
          attributes: { capacity_l: 250 },
        },
        CATEGORY,
        DEFINITIONS,
      ),
    ).toMatchObject({
      description: "",
      brand: "Gorenje",
      minOrderQty: "2",
      price: "489,00",
      vatRateBps: "2100",
      categoryId: CATEGORY,
      attributes: { capacity_l: "250", has_lock: false },
    });
  });
});

describe("validateProductForm", () => {
  it("accepts a draft and produces input the server's create schema accepts", () => {
    const result = create(
      valid({
        attributes: {
          capacity_l: "250,5",
          material: "plastic",
          has_lock: true,
          note: "  sa policama ",
        },
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input).toMatchObject({
      sku: "FR-100",
      basePriceCents: 123456,
      vatRateBps: 2100,
      minOrderQty: 1,
      attributes: {
        capacity_l: 250.5,
        material: "plastic",
        has_lock: true,
        note: "sa policama",
      },
    });
    expect(createProductSchema.safeParse(result.input).success).toBe(true);
    expect(
      attributeValuesSchema(DEFINITIONS, { complete: true }).safeParse(
        result.input.attributes,
      ).success,
    ).toBe(true);
  });

  it("edit: no SKU in the input (the update schema rejects unknown keys)", () => {
    const result = validateProductForm(valid(), {
      mode: "edit",
      complete: false,
      definitions: DEFINITIONS,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input).not.toHaveProperty("sku");
    expect(updateProductSchema.safeParse(result.input).success).toBe(true);
  });

  it("leaves empty optional attributes out instead of sending empty text", () => {
    const result = create(valid());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input.attributes).toEqual({ has_lock: false });
  });

  it("a draft may miss a required attribute; an active product may not", () => {
    expect(create(valid(), false).ok).toBe(true);
    expect(errorsOf(valid(), true)).toEqual({
      "attributes.capacity_l": "products.form.errors.attribute.required",
    });
  });

  it("names the problem of each base field", () => {
    expect(
      errorsOf(
        valid({
          sku: "",
          name: " ",
          gtin: "123",
          minOrderQty: "1,5",
          orderStep: "0",
          price: "",
          vatRateBps: "1234",
          categoryId: "",
          unit: "barrel",
        }),
      ),
    ).toEqual({
      sku: "products.form.errors.sku.required",
      name: "products.form.errors.name.required",
      gtin: "products.form.errors.gtin.invalid",
      minOrderQty: "products.form.errors.quantity.invalid",
      orderStep: "products.form.errors.quantity.invalid",
      price: "products.form.errors.price.required",
      vatRateBps: "products.form.errors.vatRateBps.required",
      categoryId: "products.form.errors.categoryId.required",
      unit: "products.form.errors.unit.required",
    });
  });

  it.each([
    [{ sku: "FR 100" }, { sku: "products.form.errors.sku.invalid" }],
    [{ name: "x".repeat(201) }, { name: "products.form.errors.name.tooLong" }],
    [
      { description: "x".repeat(5001) },
      { description: "products.form.errors.description.tooLong" },
    ],
    [{ price: "489.50" }, { price: "products.form.errors.price.invalid" }],
    [{ price: "0" }, { price: "products.form.errors.price.range" }],
    [{ price: "1.000.000,01" }, { price: "products.form.errors.price.range" }],
    [
      { minOrderQty: "5", orderStep: "2" },
      { minOrderQty: "products.form.errors.minOrderQty.multiple" },
    ],
  ])("%j → %j", (over, expected) => {
    expect(errorsOf(valid(over))).toEqual(expected);
  });

  it("names the problem of each attribute, with the limit and unit", () => {
    const result = create(
      valid({
        attributes: {
          capacity_l: "5",
          material: "wood",
          has_lock: false,
          note: "x".repeat(201),
        },
      }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errors).toEqual({
      "attributes.capacity_l": {
        key: "products.form.errors.attribute.min",
        values: { min: "20", unit: " l" },
      },
      "attributes.material": {
        key: "products.form.errors.attribute.choose",
      },
      "attributes.note": { key: "products.form.errors.attribute.textLength" },
    } satisfies FieldMessages);

    expect(errorsOf(valid({ attributes: { capacity_l: "2000" } }))).toEqual({
      "attributes.capacity_l": "products.form.errors.attribute.max",
    });
    // Not a number at all: says so, and is not also reported as missing on an active product.
    expect(
      errorsOf(valid({ attributes: { capacity_l: "12.5" } }), true),
    ).toEqual({
      "attributes.capacity_l": "products.form.errors.attribute.number",
    });
  });

  it("never sends a key the category does not define", () => {
    const result = create(
      valid({
        attributes: { capacity_l: "250", smuggled: "x", old_attr: "1" },
      }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(Object.keys(result.input.attributes ?? {}).sort()).toEqual([
      "capacity_l",
      "has_lock",
    ]);
  });
});

describe("mapProductActionError", () => {
  it("no result or an unknown error: one generic message", () => {
    expect(mapProductActionError(undefined)).toEqual({
      kind: "failed",
      formKey: "products.form.errors.form.generic",
      fields: {},
    });
    expect(
      mapProductActionError({ serverError: { code: "INTERNAL" } }),
    ).toMatchObject({ formKey: "products.form.errors.form.generic" });
  });

  it("no session → the login page", () => {
    expect(
      mapProductActionError({ serverError: { code: "UNAUTHENTICATED" } }),
    ).toEqual({ kind: "unauthenticated" });
  });

  it("a taken SKU marks the SKU field", () => {
    expect(
      mapProductActionError({
        serverError: { code: "CONFLICT", reason: "SKU_TAKEN" },
      }),
    ).toEqual({
      kind: "failed",
      formKey: "products.form.errors.form.validation",
      fields: { sku: { key: "errors.conflict.reason.SKU_TAKEN" } },
    });
  });

  it("the domain's field errors mark the form's fields", () => {
    expect(
      mapProductActionError({
        serverError: {
          code: "VALIDATION",
          fieldErrors: {
            categoryId: ["Choose an existing, active category."],
            vatRateBps: ["…"],
            basePriceCents: ["…"],
            "attributes.capacity_l": ["Must be at least 20 l."],
          },
        },
      }),
    ).toEqual({
      kind: "failed",
      formKey: "products.form.errors.form.validation",
      fields: {
        categoryId: { key: "products.form.errors.categoryId.unavailable" },
        vatRateBps: { key: "products.form.errors.vatRateBps.required" },
        price: { key: "products.form.errors.price.range" },
        "attributes.capacity_l": {
          key: "products.form.errors.attribute.invalid",
        },
      },
    });
  });

  it.each([
    [{ code: "NOT_FOUND" }, "products.errors.notFound"],
    [{ code: "FORBIDDEN" }, "products.errors.forbidden"],
    [
      { code: "CONFLICT", reason: "SUPPLIER_SUSPENDED" as const },
      "errors.conflict.reason.SUPPLIER_SUSPENDED",
    ],
    [{ code: "CONFLICT" }, "products.form.errors.form.changed"],
  ])("%j → %s", (serverError, formKey) => {
    expect(mapProductActionError({ serverError })).toMatchObject({ formKey });
  });

  it("the action's own input rejection: a form message, no fields", () => {
    expect(
      mapProductActionError({ validationErrors: { fieldErrors: {} } }),
    ).toEqual({
      kind: "failed",
      formKey: "products.form.errors.form.validation",
      fields: {},
    });
  });
});

describe("catalogue", () => {
  it("has a Montenegrin text for every key these helpers can return", () => {
    const keys = [
      ...[
        "sku.required",
        "sku.invalid",
        "name.required",
        "name.tooLong",
        "description.tooLong",
        "brand.tooLong",
        "mpn.tooLong",
        "gtin.invalid",
        "unit.required",
        "quantity.invalid",
        "minOrderQty.multiple",
        "price.required",
        "price.invalid",
        "price.range",
        "vatRateBps.required",
        "categoryId.required",
        "categoryId.unavailable",
        "field.invalid",
        "attribute.required",
        "attribute.number",
        "attribute.min",
        "attribute.max",
        "attribute.choose",
        "attribute.textLength",
        "attribute.invalid",
        "form.validation",
        "form.changed",
        "form.generic",
      ].map((k) => `products.form.errors.${k}`),
      "products.errors.notFound",
      "products.errors.forbidden",
      "errors.conflict.reason.SKU_TAKEN",
      "errors.conflict.reason.SUPPLIER_SUSPENDED",
    ];
    for (const key of keys) {
      expect(text(key), key).toEqual(expect.any(String));
    }
  });
});
