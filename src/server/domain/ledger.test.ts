/** D11-B1a: the stubs keep the final signatures and their checks; the real services replace them in D11-B1b. */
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
// The stubs never touch the database.
const tx = {} as Tx;
const supplierId = FOREIGN_ORG_ID.supplier;
const notImplemented = /not implemented yet \(D11-B1\)/;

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

describe("ledger services (stubs until D11-B1b)", () => {
  it("own ledger: a buyer and the platform get NotFound, a supplier member Forbidden", async () => {
    for (const actor of [buyerOwner, buyerMember, platform]) {
      await expect(getOwnLedger(tx, actor)).rejects.toBeInstanceOf(NotFound);
    }
    await expect(getOwnLedger(tx, supplierMember)).rejects.toBeInstanceOf(
      Forbidden,
    );
    await expect(getOwnLedger(tx, supplierOwner)).rejects.toThrow(
      notImplemented,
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
    await expect(
      getSupplierLedger(tx, platform, { supplierId }),
    ).rejects.toThrow(notImplemented);
  });

  it("the overview answers an empty page with zero KPIs for the platform only", async () => {
    await expect(listSupplierBalances(tx, platform)).resolves.toEqual({
      kpis: {
        owedToSuppliersCents: 0,
        owedBySuppliersCents: 0,
        commissionCents: 0,
        paidOutCents: 0,
      },
      items: [],
      total: 0,
      page: 1,
      pageSize: 25,
    });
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
      await expect(write(platform)).rejects.toThrow(notImplemented);
    }
  });

  it("writes validate their input before anything else happens", async () => {
    await expect(
      recordPayout(tx, platform, { supplierId, amountCents: 0 }),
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
