/**
 * Cart and contract services: what is decided BEFORE the database is touched (who may call, input validation), and the
 * pure quantity rule. The cart itself is tested against Postgres in tests/integration/cart.test.ts.
 */
import { describe, expect, it } from "vitest";
import type { Tx } from "@/server/db/tx";
import {
  acceptAgreement,
  endAgreement,
  getAgreementWith,
  listAgreements,
  rejectAgreement,
  requestAgreement,
} from "./agreements";
import {
  addCartItem,
  getCart,
  getCartCount,
  quantityProblem,
  removeCartItem,
  updateCartItem,
} from "./cart";
import { Forbidden, NotFound, Validation } from "./errors";
import { ACTORS } from "./testing/authz-harness";

const { buyerOwner, buyerMember, supplierOwner, supplierMember, platform } =
  ACTORS;
const tx = undefined as unknown as Tx; // never reached in these tests
const ID = "33333333-3333-4333-8333-333333333333";

describe("quantityProblem", () => {
  const product = { minOrderQty: 6, orderStep: 3 };
  it("accepts the minimum and its multiples of the step", () => {
    for (const q of [6, 9, 12, 99_999]) {
      expect(quantityProblem(q, product), String(q)).toBeNull();
    }
  });
  it("names the rule a quantity breaks", () => {
    expect(quantityProblem(3, product)).toMatch(/minimum order quantity is 6/);
    expect(quantityProblem(7, product)).toMatch(/multiple of 3/);
    expect(quantityProblem(100_002, product)).toMatch(/at most 100000/);
    expect(quantityProblem(6.5, product)).not.toBeNull();
  });
});

describe("cart: who may call, and input checks", () => {
  it("a supplier and the platform have no cart (NotFound)", async () => {
    for (const actor of [supplierOwner, supplierMember, platform]) {
      await expect(getCart(tx, actor)).rejects.toBeInstanceOf(NotFound);
      await expect(getCartCount(tx, actor)).rejects.toBeInstanceOf(NotFound);
      await expect(
        addCartItem(tx, actor, { productId: ID, quantity: 1 }),
      ).rejects.toBeInstanceOf(NotFound);
      await expect(
        updateCartItem(tx, actor, { productId: ID, quantity: 1 }),
      ).rejects.toBeInstanceOf(NotFound);
      await expect(
        removeCartItem(tx, actor, { productId: ID }),
      ).rejects.toBeInstanceOf(NotFound);
    }
  });

  it("writes validate their input before anything else", async () => {
    for (const actor of [buyerOwner, buyerMember]) {
      await expect(
        addCartItem(tx, actor, { productId: ID, quantity: 0 }),
      ).rejects.toBeInstanceOf(Validation);
      await expect(
        updateCartItem(tx, actor, { productId: "x", quantity: 1 }),
      ).rejects.toBeInstanceOf(Validation);
      await expect(
        removeCartItem(tx, actor, { productId: "x" }),
      ).rejects.toBeInstanceOf(Validation);
    }
  });
});

// The services with a real database: tests/integration/agreements.test.ts. Here only what happens before any query.
describe("agreements: checks before the database is touched", () => {
  it("a supplier or the platform has no standing as a buyer: none", async () => {
    for (const actor of [supplierOwner, platform]) {
      await expect(getAgreementWith(tx, actor, "org-1")).resolves.toEqual({
        status: "none",
      });
    }
  });

  it("the list validates its paging and status filter", async () => {
    await expect(
      listAgreements(tx, buyerOwner, { pageSize: 101 }),
    ).rejects.toBeInstanceOf(Validation);
    await expect(
      listAgreements(tx, buyerOwner, { status: "paused" as never }),
    ).rejects.toBeInstanceOf(Validation);
  });

  it("only a buyer requests; only a supplier accepts or rejects (NotFound otherwise)", async () => {
    await expect(
      requestAgreement(tx, supplierOwner, { supplierOrgId: "org-1" }),
    ).rejects.toBeInstanceOf(NotFound);
    await expect(
      acceptAgreement(tx, buyerOwner, { agreementId: ID }),
    ).rejects.toBeInstanceOf(NotFound);
    await expect(
      rejectAgreement(tx, buyerOwner, { agreementId: ID }),
    ).rejects.toBeInstanceOf(NotFound);
  });

  it("writes validate their input first", async () => {
    await expect(
      requestAgreement(tx, buyerOwner, { supplierOrgId: "" }),
    ).rejects.toBeInstanceOf(Validation);
    await expect(
      acceptAgreement(tx, supplierOwner, {
        agreementId: ID,
        paymentTermDays: 400,
      }),
    ).rejects.toBeInstanceOf(Validation);
    await expect(
      endAgreement(tx, buyerOwner, { agreementId: "not-a-uuid" }),
    ).rejects.toBeInstanceOf(Validation);
  });

  it("ending needs an owner: a member is refused", async () => {
    await expect(
      endAgreement(tx, buyerMember, { agreementId: ID }),
    ).rejects.toBeInstanceOf(Forbidden);
  });
});
