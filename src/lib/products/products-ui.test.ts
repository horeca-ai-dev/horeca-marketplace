import { describe, expect, it } from "vitest";
import messages from "../../../messages/sr-Latn-ME.json";
import { PAGE_SIZE, readProductListQuery } from "./list-query";
import {
  productRowActions,
  productStatusFailure,
  type ProductStatusErrorKey,
} from "./status-actions";

const CATEGORY = "33333333-3333-4333-8333-333333333333";

describe("readProductListQuery", () => {
  it("no parameters: the default list, page 1, nothing filtered", () => {
    expect(readProductListQuery({})).toEqual({
      input: {
        q: undefined,
        status: undefined,
        categoryId: undefined,
        sort: undefined,
        dir: undefined,
        page: 1,
        pageSize: PAGE_SIZE,
      },
      filtered: false,
    });
  });

  it("reads every valid parameter", () => {
    const { input, filtered } = readProductListQuery({
      q: "  frižider ",
      status: "active",
      category: CATEGORY,
      sort: "basePriceCents",
      dir: "desc",
      page: "3",
    });
    expect(input).toMatchObject({
      q: "frižider",
      status: "active",
      categoryId: CATEGORY,
      sort: "basePriceCents",
      dir: "desc",
      page: 3,
    });
    expect(filtered).toBe(true);
  });

  it("drops bad values one by one instead of failing the page", () => {
    const { input, filtered } = readProductListQuery({
      q: "   ",
      status: "deleted",
      category: "not-a-uuid",
      sort: "supplierOrgId",
      dir: "desc",
      page: "-2",
    });
    expect(input).toMatchObject({
      q: undefined,
      status: undefined,
      categoryId: undefined,
      sort: undefined,
      dir: undefined, // a direction without a valid sort means nothing
      page: 1,
    });
    expect(filtered).toBe(false);
    expect(readProductListQuery({ page: "2.5" }).input.page).toBe(1);
    expect(readProductListQuery({ q: "x".repeat(101) }).input.q).toBe(
      undefined,
    );
  });

  it("a repeated parameter uses its first value", () => {
    expect(
      readProductListQuery({ status: ["archived", "active"] }).input.status,
    ).toBe("archived");
  });
});

describe("productRowActions (from the status machine)", () => {
  it("draft: activate visible, archive in the menu", () => {
    expect(productRowActions("draft")).toEqual({
      visible: "activate",
      menu: ["archive"],
    });
  });

  it("active: deactivate visible, archive in the menu", () => {
    expect(productRowActions("active")).toEqual({
      visible: "deactivate",
      menu: ["archive"],
    });
  });

  it("archived: restore visible, nothing in the menu (never straight to active)", () => {
    expect(productRowActions("archived")).toEqual({
      visible: "restore",
      menu: [],
    });
  });
});

describe("productStatusFailure", () => {
  const conflict = (reason?: string) => ({
    serverError: { code: "CONFLICT", reason: reason as never },
  });
  const keyOf = (f: ReturnType<typeof productStatusFailure>) =>
    f.kind === "message" ? f.key : f.kind;

  it("maps each server answer to a catalogue key", () => {
    const cases: [Parameters<typeof productStatusFailure>[0], string][] = [
      [undefined, "products.errors.generic"],
      [{ validationErrors: {} }, "products.errors.generic"],
      [{ serverError: { code: "UNAUTHENTICATED" } }, "unauthenticated"],
      [{ serverError: { code: "NOT_FOUND" } }, "products.errors.notFound"],
      [{ serverError: { code: "FORBIDDEN" } }, "products.errors.forbidden"],
      [{ serverError: { code: "INTERNAL" } }, "products.errors.generic"],
      [
        conflict("SUPPLIER_SUSPENDED"),
        "errors.conflict.reason.SUPPLIER_SUSPENDED",
      ],
      [
        conflict("PRODUCT_STATUS_INVALID"),
        "errors.conflict.reason.PRODUCT_STATUS_INVALID",
      ],
      [conflict(), "errors.conflict.message"],
      [
        {
          serverError: {
            code: "VALIDATION",
            fieldErrors: { "attributes.capacity_l": ["Required"] },
          },
        },
        "products.errors.incomplete",
      ],
      [
        {
          serverError: {
            code: "VALIDATION",
            fieldErrors: { categoryId: ["…"] },
          },
        },
        "products.errors.category",
      ],
    ];
    for (const [result, key] of cases) {
      expect(keyOf(productStatusFailure(result))).toBe(key);
    }
  });

  it("every key it can return exists in the catalogue", () => {
    const keys: ProductStatusErrorKey[] = [
      "products.errors.incomplete",
      "products.errors.category",
      "products.errors.notFound",
      "products.errors.forbidden",
      "products.errors.generic",
      "errors.conflict.message",
      "errors.conflict.reason.SUPPLIER_SUSPENDED",
      "errors.conflict.reason.PRODUCT_STATUS_INVALID",
    ];
    for (const key of keys) {
      const value = key
        .split(".")
        .reduce<unknown>(
          (node, part) => (node as Record<string, unknown>)?.[part],
          messages,
        );
      expect(value, key).toEqual(expect.any(String));
    }
  });
});
