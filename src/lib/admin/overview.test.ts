import { describe, expect, it } from "vitest";
import { readAdminOrderListQuery } from "@/lib/orders/admin-order-list-query";
import { adminOrdersHref, suppliersNeedingAction } from "./overview";

const row = (
  legalName: string,
  balanceCents: number,
  availableForPayoutCents: number,
) => ({
  supplierId: `id-${legalName}`,
  legalName,
  balanceCents,
  availableForPayoutCents,
});

// Sign (src/lib/schemas/ledger.ts): + = the platform owes the supplier more.
describe("suppliersNeedingAction", () => {
  it("a supplier that can be paid out shows that amount, not the whole balance", () => {
    expect(suppliersNeedingAction([row("A", 10_000, 6_000)])).toEqual([
      {
        supplierId: "id-A",
        legalName: "A",
        payableCents: 6_000,
        owedCents: null,
      },
    ]);
  });

  it("a supplier that owes the platform shows the debt without its sign", () => {
    expect(suppliersNeedingAction([row("A", -400, 0)])).toEqual([
      {
        supplierId: "id-A",
        legalName: "A",
        payableCents: null,
        owedCents: 400,
      },
    ]);
  });

  it("leaves out a settled supplier and one whose whole balance awaits card payment", () => {
    expect(
      suppliersNeedingAction([row("A", 0, 0), row("B", 5_000, 0)]),
    ).toEqual([]);
  });

  it("orders by the amount that needs action, largest first, whichever side it is on", () => {
    const names = suppliersNeedingAction([
      row("A", 100, 100),
      row("B", -900, 0),
      row("C", 5_000, 300),
    ]).map((a) => a.legalName);
    expect(names).toEqual(["B", "C", "A"]);
  });

  it("orders equal amounts by name", () => {
    const names = suppliersNeedingAction([
      row("Š", 100, 100),
      row("B", -100, 0),
      row("A", 100, 100),
    ]).map((a) => a.legalName);
    expect(names).toEqual(["A", "B", "Š"]);
  });

  it("does not change the rows it was given", () => {
    const rows = [row("A", 100, 100), row("B", 900, 900)];
    suppliersNeedingAction(rows);
    expect(rows.map((r) => r.legalName)).toEqual(["A", "B"]);
  });
});

describe("adminOrdersHref", () => {
  it("sets the list's own filter parameters", () => {
    expect(adminOrdersHref({ status: "in_progress" })).toBe(
      "/admin/porudzbine?status=in_progress",
    );
    expect(adminOrdersHref({ paymentStatus: "unpaid" })).toBe(
      "/admin/porudzbine?payment=unpaid",
    );
    expect(adminOrdersHref({ paymentStatus: "refund_due" })).toBe(
      "/admin/porudzbine?payment=refund_due",
    );
  });

  it("opens one order's panel", () => {
    expect(
      adminOrdersHref({ open: "00000000-0000-4000-8000-000000000001" }),
    ).toBe("/admin/porudzbine?open=00000000-0000-4000-8000-000000000001");
  });

  // The link and the list must agree: what the overview links to is what /admin/porudzbine reads.
  it.each([
    [{ status: "in_progress" } as const],
    [{ paymentStatus: "unpaid" } as const],
    [{ paymentStatus: "refund_due" } as const],
  ])("%o is read back by the list as the same filter", (target) => {
    const params = Object.fromEntries(
      new URL(adminOrdersHref(target), "http://x").searchParams,
    );
    const { input, filtered } = readAdminOrderListQuery(params);
    expect(filtered).toBe(true);
    expect(input).toMatchObject(target);
  });
});
