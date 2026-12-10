/**
 * The admin's overview at /admin (D13-A2) — pure, no React: which suppliers need the platform to do something, and
 * the links into /admin/porudzbine. Nothing is added up here (rule 7): every amount is the domain's
 * (`listSupplierBalances`), this file only chooses and orders rows.
 */
import { owedColumns } from "@/lib/ledger/admin-ledger";
import { ADMIN_ORDER_FILTER_PARAMS } from "@/lib/orders/admin-order-list-query";
import type { SupplierBalanceRow } from "@/lib/schemas/ledger";
import type { OrderPaymentStatus, OrderStatus } from "@/lib/schemas/order";

/** Every list on the overview shows at most this many rows — and always reserves their height (no layout shift). */
export const OVERVIEW_ROWS = 5;

/**
 * How many suppliers the overview reads to find the ones that need action: `listSupplierBalances`' largest page.
 * With more suppliers than this the per-supplier list would be incomplete, so the page does not show it.
 */
export const OVERVIEW_SUPPLIER_SCAN = 100;

export const ADMIN_ORDERS_PATH = "/admin/porudzbine";

/** A supplier the platform has something to record for: exactly one of the two amounts is set. */
export type SupplierAction = {
  supplierId: string;
  legalName: string;
  /** What may be paid out now (`availableForPayoutCents`), when it is above 0. */
  payableCents: number | null;
  /** What the supplier owes the platform (a negative balance, unsigned). */
  owedCents: number | null;
};

type BalanceRow = Pick<
  SupplierBalanceRow,
  "supplierId" | "legalName" | "balanceCents" | "availableForPayoutCents"
>;

/**
 * The suppliers with something to do, largest amount first (the same amount → by name):
 *   - a payout is possible (`availableForPayoutCents` > 0), or
 *   - the supplier owes the platform (balance < 0: direct-mode commission).
 * A positive balance that still awaits card payment in full is NOT an action: nothing can be paid out yet.
 */
export function suppliersNeedingAction(
  rows: readonly BalanceRow[],
): SupplierAction[] {
  const actions: SupplierAction[] = [];
  for (const row of rows) {
    const payableCents =
      row.availableForPayoutCents > 0 ? row.availableForPayoutCents : null;
    const owedCents = owedColumns(row.balanceCents).supplierOwesCents;
    if (payableCents === null && owedCents === null) continue;
    actions.push({
      supplierId: row.supplierId,
      legalName: row.legalName,
      payableCents,
      owedCents,
    });
  }
  const amount = (a: SupplierAction) => a.payableCents ?? a.owedCents ?? 0;
  return actions.sort(
    (a, b) =>
      amount(b) - amount(a) ||
      a.legalName.localeCompare(b.legalName, "sr-Latn-ME"),
  );
}

/**
 * A link into /admin/porudzbine: the list with one filter set, or with one order's panel open. The parameter names
 * are the list's own (`ADMIN_ORDER_FILTER_PARAMS`), and the types allow only values of the shared enums.
 */
export function adminOrdersHref(
  target:
    | { status: OrderStatus }
    | { paymentStatus: OrderPaymentStatus }
    | { open: string },
): string {
  const query = new URLSearchParams();
  if ("status" in target)
    query.set(ADMIN_ORDER_FILTER_PARAMS.status, target.status);
  else if ("paymentStatus" in target)
    query.set(ADMIN_ORDER_FILTER_PARAMS.paymentStatus, target.paymentStatus);
  else query.set("open", target.open);
  return `${ADMIN_ORDERS_PATH}?${query.toString()}`;
}
