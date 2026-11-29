import { describe, expect, it } from "vitest";
import { queues } from "./queues";
import { parseSearchSyncBatch } from "./search-sync";

const PRODUCT = "11111111-1111-4111-8111-111111111111";
const CATEGORY = "22222222-2222-4222-8222-222222222222";

describe("search.sync payloads", () => {
  it("names exactly one of: a product, a supplier, a category", () => {
    const ok = (data: unknown) => queues["search.sync"].safeParse(data).success;
    expect(ok({ productId: PRODUCT })).toBe(true);
    expect(ok({ supplierOrgId: "org-a" })).toBe(true);
    expect(ok({ categoryId: CATEGORY })).toBe(true);

    expect(ok({ productId: PRODUCT, supplierOrgId: "org-a" })).toBe(false);
    expect(ok({ productId: "not-a-uuid" })).toBe(false);
    expect(ok({ categoryId: CATEGORY, visible: true })).toBe(false); // nothing but ids
    expect(ok({ supplierOrgId: "" })).toBe(false);
    expect(ok({})).toBe(false);
    expect(ok(null)).toBe(false);
  });

  it("a batch keeps its valid payloads and drops the malformed ones instead of failing", () => {
    expect(
      parseSearchSyncBatch([
        { productId: PRODUCT },
        { productId: "x" },
        "garbage",
        { categoryId: CATEGORY },
        { supplierOrgId: "org-a", extra: 1 },
      ]),
    ).toEqual([{ productId: PRODUCT }, { categoryId: CATEGORY }]);
  });
});
