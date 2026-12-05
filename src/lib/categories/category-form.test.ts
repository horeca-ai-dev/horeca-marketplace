import { describe, expect, it } from "vitest";
import {
  CATEGORY_NAME_MAX,
  renameCategorySchema,
} from "@/lib/schemas/category";
import {
  CATEGORY_NAME_MIN,
  mapCategoryActionError,
  parseCategoryName,
} from "./category-form";

describe("parseCategoryName", () => {
  it("trims the name", () => {
    expect(parseCategoryName("  Rashladne vitrine ")).toEqual({
      ok: true,
      name: "Rashladne vitrine",
    });
  });

  it.each([
    ["", "required"],
    ["   ", "required"],
    ["a", "tooShort"],
    [" a ", "tooShort"],
    ["a".repeat(CATEGORY_NAME_MAX + 1), "tooLong"],
  ])("%j → %s", (text, error) => {
    expect(parseCategoryName(text)).toEqual({ ok: false, error });
  });

  it("agrees with the shared schema at both limits", () => {
    const categoryId = "00000000-0000-4000-8000-000000000001";
    const names = [
      "a".repeat(CATEGORY_NAME_MIN - 1),
      "a".repeat(CATEGORY_NAME_MIN),
      "a".repeat(CATEGORY_NAME_MAX),
      "a".repeat(CATEGORY_NAME_MAX + 1),
    ];
    for (const name of names) {
      expect(parseCategoryName(name).ok).toBe(
        renameCategorySchema.safeParse({ categoryId, name }).success,
      );
    }
  });
});

describe("mapCategoryActionError", () => {
  const conflict = (reason?: string) =>
    mapCategoryActionError({ serverError: { code: "CONFLICT", reason } });

  it("no answer → generic", () => {
    expect(mapCategoryActionError(undefined)).toEqual({
      kind: "failed",
      key: "adminCategories.errors.generic",
      stale: false,
    });
  });

  it("Zod rejected the input → invalid", () => {
    expect(mapCategoryActionError({ validationErrors: {} })).toMatchObject({
      key: "adminCategories.errors.invalid",
    });
  });

  it("VALIDATION on parentId → the three-levels text, and the tree is read again", () => {
    expect(
      mapCategoryActionError({
        serverError: { code: "VALIDATION", fieldErrors: { parentId: ["x"] } },
      }),
    ).toMatchObject({ key: "adminCategories.errors.tooDeep", stale: true });
  });

  it("another VALIDATION → invalid", () => {
    expect(
      mapCategoryActionError({
        serverError: { code: "VALIDATION", fieldErrors: { name: ["x"] } },
      }),
    ).toMatchObject({ key: "adminCategories.errors.invalid", stale: false });
  });

  it("the name is taken → at the name field, the tree stays", () => {
    expect(conflict("CATEGORY_NAME_TAKEN")).toEqual({
      kind: "failed",
      key: "errors.conflict.reason.CATEGORY_NAME_TAKEN",
      stale: false,
      field: "name",
    });
  });

  it("the parent has products → its own text, on the form", () => {
    expect(conflict("CATEGORY_HAS_PRODUCTS")).toEqual({
      kind: "failed",
      key: "errors.conflict.reason.CATEGORY_HAS_PRODUCTS",
      stale: false,
    });
  });

  it("the parent was deactivated → its own text, and the tree is read again", () => {
    expect(conflict("CATEGORY_INACTIVE")).toMatchObject({
      key: "errors.conflict.reason.CATEGORY_INACTIVE",
      stale: true,
    });
  });

  it("a conflict without a known reason → the shared text", () => {
    expect(conflict()).toMatchObject({
      key: "errors.conflict.message",
      stale: true,
    });
    expect(conflict("SKU_TAKEN")).toMatchObject({
      key: "errors.conflict.message",
    });
  });

  it("NOT_FOUND → notFound, stale", () => {
    expect(
      mapCategoryActionError({ serverError: { code: "NOT_FOUND" } }),
    ).toMatchObject({ key: "adminCategories.errors.notFound", stale: true });
  });

  it("FORBIDDEN → the shared role text", () => {
    expect(
      mapCategoryActionError({ serverError: { code: "FORBIDDEN" } }),
    ).toMatchObject({ key: "errors.forbidden.message" });
  });

  it("UNAUTHENTICATED → the caller goes to the login page", () => {
    expect(
      mapCategoryActionError({ serverError: { code: "UNAUTHENTICATED" } }),
    ).toEqual({ kind: "unauthenticated" });
  });

  it("anything else → generic", () => {
    expect(
      mapCategoryActionError({ serverError: { code: "INTERNAL" } }),
    ).toMatchObject({ key: "adminCategories.errors.generic" });
  });
});
