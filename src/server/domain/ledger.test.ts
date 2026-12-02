/**
 * D11-B1: the checks every ledger service makes BEFORE it touches the database — the area, the role and the input.
 * The queries and writes themselves are tested against Postgres in tests/integration/ledger.test.ts.
 */
import { describe, expect, it } from "vitest";
import type { Tx } from "@/server/db/tx";
import { Forbidden, NotFound, Validation } from "./errors";
import {
  getDefaultCommissionRate,
  getOwnLedger,
  getSupplierLedger,
  listSupplierBalances,
  recordAdjustment,
  recordCommissionPayment,
  recordPayout,
  setDefaultCommissionRate,
} from "./ledger";
import { ACTORS, FOREIGN_ORG_ID } from "./testing/authz-harness";

const { buyerOwner, buyerMember, supplierOwner, supplierMember, platform } =
  ACTORS;
// Every call below is refused before the first query: a database access here would throw on this empty object.
const tx = {} as Tx;
const supplierId = FOREIGN_ORG_ID.supplier;

const writes = [
  (actor: typeof platform) =>
    recordPayout(tx, actor, { supplierId, amountCents: 100 }),
  (actor: typeof platform) =>
    recordAdjustment(tx, actor, {
      supplierId,
      amountCents: -100,
      description: "Ispravka",
    }),
  (actor: typeof platform) =>
    recordCommissionPayment(tx, actor, { supplierId, amountCents: 100 }),
  (actor: typeof platform) =>
    setDefaultCommissionRate(tx, actor, { rateBps: 800 }),
];

describe("ledger services: refused before the database", () => {
  it("own ledger: a buyer and the platform get NotFound, a supplier member Forbidden", async () => {
    for (const actor of [buyerOwner, buyerMember, platform]) {
      await expect(getOwnLedger(tx, actor)).rejects.toBeInstanceOf(NotFound);
    }
    await expect(getOwnLedger(tx, supplierMember)).rejects.toBeInstanceOf(
      Forbidden,
    );
  });

  it("a supplier's ledger: buyers NotFound, a supplier member Forbidden, another supplier's id NotFound", async () => {
    for (const actor of [buyerOwner, buyerMember]) {
      await expect(
        getSupplierLedger(tx, actor, { supplierId }),
      ).rejects.toBeInstanceOf(NotFound);
    }
    await expect(
      getSupplierLedger(tx, supplierMember, { supplierId }),
    ).rejects.toBeInstanceOf(Forbidden);
    await expect(
      getSupplierLedger(tx, supplierOwner, { supplierId }),
    ).rejects.toBeInstanceOf(NotFound);
  });

  it("the overview and the default rate are for the platform only", async () => {
    for (const actor of [buyerOwner, supplierOwner, supplierMember]) {
      await expect(listSupplierBalances(tx, actor)).rejects.toBeInstanceOf(
        NotFound,
      );
      await expect(getDefaultCommissionRate(tx, actor)).rejects.toBeInstanceOf(
        NotFound,
      );
    }
  });

  it("writes are for the platform only: everybody else gets NotFound (another area)", async () => {
    for (const write of writes) {
      for (const actor of [
        buyerOwner,
        buyerMember,
        supplierOwner,
        supplierMember,
      ]) {
        await expect(write(actor)).rejects.toBeInstanceOf(NotFound);
      }
    }
  });

  it("reads and writes validate their input first", async () => {
    await expect(
      getSupplierLedger(tx, platform, { supplierId, pageSize: 101 }),
    ).rejects.toBeInstanceOf(Validation);
    await expect(
      listSupplierBalances(tx, platform, { page: 0 }),
    ).rejects.toBeInstanceOf(Validation);
    await expect(
      recordPayout(tx, platform, { supplierId, amountCents: 0 }),
    ).rejects.toBeInstanceOf(Validation);
    await expect(
      recordCommissionPayment(tx, platform, { supplierId, amountCents: -5 }),
    ).rejects.toBeInstanceOf(Validation);
    await expect(
      recordAdjustment(tx, platform, {
        supplierId,
        amountCents: 0,
        description: "Ispravka",
      }),
    ).rejects.toBeInstanceOf(Validation);
    await expect(
      setDefaultCommissionRate(tx, platform, { rateBps: 10_001 }),
    ).rejects.toBeInstanceOf(Validation);
  });
});
