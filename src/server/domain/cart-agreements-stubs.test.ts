/**
 * The stubs of D8-B1a: who may call them, what they check, and what they answer for now. D8-B1 and D8-B4 replace these
 * with the real tests (integration tests against Postgres).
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
  removeCartItem,
  updateCartItem,
} from "./cart";
import { Forbidden, NotFound, Validation } from "./errors";
import { ACTORS } from "./testing/authz-harness";

const { buyerOwner, buyerMember, supplierOwner, supplierMember, platform } =
  ACTORS;
const tx = undefined as unknown as Tx;
const ID = "33333333-3333-4333-8333-333333333333";

describe("cart stubs", () => {
  it("a buyer reads an empty cart and a count of 0", async () => {
    for (const actor of [buyerOwner, buyerMember]) {
      await expect(getCart(tx, actor)).resolves.toEqual({
        groups: [],
        lineCount: 0,
        totalCents: 0,
      });
      await expect(getCartCount(tx, actor)).resolves.toBe(0);
    }
  });

  it("a supplier and the platform have no cart (NotFound)", async () => {
    for (const actor of [supplierOwner, supplierMember, platform]) {
      await expect(getCart(tx, actor)).rejects.toBeInstanceOf(NotFound);
      await expect(getCartCount(tx, actor)).rejects.toBeInstanceOf(NotFound);
      await expect(
        addCartItem(tx, actor, { productId: ID, quantity: 1 }),
      ).rejects.toBeInstanceOf(NotFound);
    }
  });

  it("writes validate their input first, then say they are not implemented", async () => {
    await expect(
      addCartItem(tx, buyerOwner, { productId: ID, quantity: 0 }),
    ).rejects.toBeInstanceOf(Validation);
    await expect(
      updateCartItem(tx, buyerOwner, { productId: "x", quantity: 1 }),
    ).rejects.toBeInstanceOf(Validation);
    await expect(
      removeCartItem(tx, buyerOwner, { productId: ID }),
    ).rejects.toThrow(/not implemented/);
    await expect(
      addCartItem(tx, buyerOwner, { productId: ID, quantity: 1 }),
    ).rejects.toThrow(/not implemented/);
  });
});

describe("agreement stubs", () => {
  it("both sides and the platform read: no contract, an empty page", async () => {
    for (const actor of [buyerOwner, supplierOwner, platform]) {
      await expect(getAgreementWith(tx, actor, "org-1")).resolves.toEqual({
        status: "none",
      });
      await expect(listAgreements(tx, actor)).resolves.toEqual({
        items: [],
        total: 0,
        page: 1,
        pageSize: 25,
      });
    }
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

  it("writes validate their input first, then say they are not implemented", async () => {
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
      requestAgreement(tx, buyerOwner, { supplierOrgId: "org-1" }),
    ).rejects.toThrow(/not implemented/);
    await expect(
      endAgreement(tx, buyerOwner, { agreementId: ID }),
    ).rejects.toThrow(/not implemented/);
  });

  it("ending needs an owner: a member is refused", async () => {
    await expect(
      endAgreement(tx, buyerMember, { agreementId: ID }),
    ).rejects.toBeInstanceOf(Forbidden);
  });
});
