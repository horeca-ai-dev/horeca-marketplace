/** D10-B1a: the stubs keep the final signatures and their checks; the real queries replace them in D10-B1b. */
import { describe, expect, it } from "vitest";
import type { Tx } from "@/server/db/tx";
import { NotFound, Validation } from "./errors";
import { getOrder, getSubOrder, listOrders, listSubOrders } from "./orders";
import { ACTORS } from "./testing/authz-harness";

const { buyerOwner, buyerMember, supplierOwner, supplierMember, platform } =
  ACTORS;
// The stubs never touch the database.
const tx = {} as Tx;
const uuid = "11111111-1111-4111-8111-111111111111";
const emptyPage = { items: [], total: 0, page: 1, pageSize: 25 };

describe("order queries (stubs until D10-B1b)", () => {
  it("orders: a supplier gets NotFound for the list and the detail (a supplier never reads orders)", async () => {
    for (const actor of [supplierOwner, supplierMember]) {
      await expect(listOrders(tx, actor)).rejects.toBeInstanceOf(NotFound);
      await expect(
        getOrder(tx, actor, { orderId: uuid }),
      ).rejects.toBeInstanceOf(NotFound);
    }
  });

  it("lists answer an empty page for everyone allowed, with the requested paging", async () => {
    for (const actor of [buyerOwner, buyerMember, platform]) {
      await expect(listOrders(tx, actor)).resolves.toEqual(emptyPage);
    }
    for (const actor of [
      buyerOwner,
      buyerMember,
      supplierOwner,
      supplierMember,
      platform,
    ]) {
      await expect(listSubOrders(tx, actor)).resolves.toEqual(emptyPage);
    }
    await expect(
      listSubOrders(tx, supplierMember, { page: 3, pageSize: 10 }),
    ).resolves.toEqual({ items: [], total: 0, page: 3, pageSize: 10 });
  });

  it("validate the input first (Validation), then say they are not implemented", async () => {
    await expect(
      listOrders(tx, buyerMember, { pageSize: 500 }),
    ).rejects.toBeInstanceOf(Validation);
    await expect(
      listSubOrders(tx, supplierMember, { status: "lost" as never }),
    ).rejects.toBeInstanceOf(Validation);
    await expect(
      getOrder(tx, buyerMember, { orderId: "nope" }),
    ).rejects.toBeInstanceOf(Validation);
    await expect(
      getSubOrder(tx, supplierMember, { subOrderId: "nope" }),
    ).rejects.toBeInstanceOf(Validation);
    await expect(getOrder(tx, buyerMember, { orderId: uuid })).rejects.toThrow(
      /not implemented/,
    );
    await expect(
      getSubOrder(tx, supplierMember, { subOrderId: uuid }),
    ).rejects.toThrow(/not implemented/);
  });
});
