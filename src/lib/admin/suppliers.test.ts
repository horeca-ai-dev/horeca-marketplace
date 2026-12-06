import { describe, expect, it } from "vitest";
import { readSuppliersQuery, SUPPLIERS_PAGE_SIZE } from "./suppliers";

describe("readSuppliersQuery", () => {
  it("reads ?page=<n>", () => {
    expect(readSuppliersQuery({ page: "3" })).toEqual({
      page: 3,
      pageSize: SUPPLIERS_PAGE_SIZE,
    });
    expect(readSuppliersQuery({ page: ["2", "9"] }).page).toBe(2);
  });

  it("answers page 1 for a missing or bad page, never an error", () => {
    for (const page of [undefined, "", "0", "-4", "1.5", "abc", "1e99"]) {
      expect(readSuppliersQuery({ page }).page).toBe(1);
    }
  });

  it("ignores every other parameter", () => {
    expect(readSuppliersQuery({ pageSize: "500", sort: "taxId" })).toEqual({
      page: 1,
      pageSize: SUPPLIERS_PAGE_SIZE,
    });
  });
});
