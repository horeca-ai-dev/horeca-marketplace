/**
 * The checks the order queries make BEFORE touching the database (policy, input). What they read is tested against a
 * real database in tests/integration/order-queries.test.ts.
 */
import { describe, expect, it } from "vitest";
import type { Tx } from "@/server/db/tx";
import { NotFound, Validation } from "./errors";
import { getOrder, getSubOrder, listOrders, listSubOrders } from "./orders";
import { ACTORS } from "./testing/authz-harness";

const { buyerMember, supplierOwner, supplierMember } = ACTORS;
// Never reached: every case below is refused before the first query.
const tx = {} as Tx;
const uuid = "11111111-1111-4111-8111-111111111111";

describe("order queries: refused before the database", () => {
  it("orders: a supplier gets NotFound for the list and the detail (a supplier never reads orders)", async () => {
    for (const actor of [supplierOwner, supplierMember]) {
      await expect(listOrders(tx, actor)).rejects.toBeInstanceOf(NotFound);
      await expect(
        getOrder(tx, actor, { orderId: uuid }),
      ).rejects.toBeInstanceOf(NotFound);
    }
  });

  it("lists: an invalid filter or page size is a Validation error", async () => {
    await expect(
      listOrders(tx, buyerMember, { pageSize: 500 }),
    ).rejects.toBeInstanceOf(Validation);
    await expect(
      listSubOrders(tx, supplierMember, { status: "lost" as never }),
    ).rejects.toBeInstanceOf(Validation);
    await expect(
      listOrders(tx, buyerMember, { paymentStatus: "lost" as never }),
    ).rejects.toBeInstanceOf(Validation);
  });

  it("details: a malformed id (or extra keys) is NotFound, not a Validation error — the page shows a 404", async () => {
    for (const orderId of ["nope", "ORD-2026-000001", ""]) {
      await expect(
        getOrder(tx, buyerMember, { orderId }),
      ).rejects.toBeInstanceOf(NotFound);
    }
    await expect(
      getOrder(tx, buyerMember, {
        orderId: uuid,
        buyerOrgId: "org-b",
      } as never),
    ).rejects.toBeInstanceOf(NotFound);
    await expect(
      getSubOrder(tx, supplierMember, { subOrderId: "nope" }),
    ).rejects.toBeInstanceOf(NotFound);
  });
});
