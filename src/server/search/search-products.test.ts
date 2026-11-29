/**
 * searchProducts checks its input before it touches Postgres or Meilisearch. The search itself is tested against
 * the real services in tests/integration/search-products.test.ts.
 */
import { describe, expect, it } from "vitest";
import { Validation } from "@/server/domain/errors";
import { ACTORS } from "@/server/domain/testing/authz-harness";
import { searchProducts } from "./search-products";

const { buyerOwner } = ACTORS;
const CATEGORY = "22222222-2222-4222-8222-222222222222";

describe("searchProducts: input checks before any I/O", () => {
  it("a price range upside down is a Validation error", async () => {
    await expect(
      searchProducts(buyerOwner, { minPriceCents: 9, maxPriceCents: 1 }),
    ).rejects.toBeInstanceOf(Validation);
  });

  it("attribute filters without a category are a Validation error", async () => {
    await expect(
      searchProducts(buyerOwner, { attributes: { no_frost: true } }),
    ).rejects.toBeInstanceOf(Validation);
  });

  it("unknown keys are a Validation error", async () => {
    await expect(
      searchProducts(buyerOwner, {
        categoryId: CATEGORY,
        filter: "price_cents > 0",
      } as never),
    ).rejects.toBeInstanceOf(Validation);
  });
});
