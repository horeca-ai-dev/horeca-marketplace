/**
 * The stubs of D7-B2a: their signatures, who may call them, and what they answer for now. D7-B2b replaces these
 * tests with the real ones (integration tests against Postgres and Meilisearch).
 */
import { describe, expect, it } from "vitest";
import { getProductDetail } from "@/server/domain/product-detail";
import { NotFound, Validation } from "@/server/domain/errors";
import { ACTORS } from "@/server/domain/testing/authz-harness";
import type { Tx } from "@/server/db/tx";
import { searchProducts } from "./search-products";

const { buyerOwner, buyerMember, supplierOwner, platform } = ACTORS;

describe("searchProducts (stub)", () => {
  it("answers an empty result for every kind of logged-in organization", async () => {
    for (const actor of [buyerOwner, buyerMember, supplierOwner, platform]) {
      const result = await searchProducts(actor, {});
      expect(result).toEqual({
        items: [],
        total: 0,
        page: 1,
        pageSize: 24,
        facets: {
          categories: [],
          suppliers: [],
          priceRange: null,
          attributes: [],
        },
      });
    }
  });

  it("echoes the page and page size that were asked for", async () => {
    const result = await searchProducts(buyerOwner, { page: 3, pageSize: 48 });
    expect([result.page, result.pageSize]).toEqual([3, 48]);
  });

  it("works without any filters argument", async () => {
    await expect(searchProducts(buyerOwner)).resolves.toMatchObject({
      total: 0,
    });
  });

  it("validates the filters: field errors, not a crash", async () => {
    await expect(
      searchProducts(buyerOwner, { minPriceCents: 9, maxPriceCents: 1 }),
    ).rejects.toBeInstanceOf(Validation);
  });
});

describe("getProductDetail (stub)", () => {
  const noTx = undefined as unknown as Tx;
  const id = "33333333-3333-4333-8333-333333333333";

  it("answers NotFound for now", async () => {
    await expect(getProductDetail(noTx, buyerOwner, id)).rejects.toBeInstanceOf(
      NotFound,
    );
  });
});
