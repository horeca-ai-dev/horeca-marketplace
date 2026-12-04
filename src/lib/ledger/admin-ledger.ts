/**
 * The admin's commission & ledgers screens (D11-A2) — pure, no React: where they live and how an overview row states
 * a supplier's balance. The sign rule and the words are ledger-view.ts's (`balanceStatement`); nothing is added up
 * here (rule 7) — every amount is the domain's (`listSupplierBalances`, `getSupplierLedger`).
 */
import type { LedgerTotals } from "@/lib/schemas/ledger";
import { balanceStatement } from "./ledger-view";

/** The overview: KPIs and every supplier's totals. */
export const ADMIN_COMMISSION_PATH = "/admin/commission";

/**
 * One supplier's ledger page. The id names WHICH supplier the platform looks at — it is not the actor's organization
 * (rule 3); `getSupplierLedger` answers NotFound for an id that is not a supplier.
 */
export function supplierLedgerHref(supplierId: string): string {
  return `${ADMIN_COMMISSION_PATH}/${encodeURIComponent(supplierId)}`;
}

/**
 * The overview's two amount columns for one supplier: "Platforma duguje" and "Dobavljač duguje", each unsigned. A
 * balance sits in exactly one of them; a settled supplier in neither (`null` in both: the row says "Izmireno").
 */
export function owedColumns(balanceCents: number): {
  platformOwesCents: number | null;
  supplierOwesCents: number | null;
} {
  const { kind, amountCents } = balanceStatement(balanceCents);
  return {
    platformOwesCents: kind === "platformOwes" ? amountCents : null,
    supplierOwesCents: kind === "supplierOwes" ? amountCents : null,
  };
}

/**
 * Whether "Evidentirajte isplatu" is offered on a supplier's page, and up to how much (#200). Both numbers are the
 * domain's (`LedgerTotals`, money.ts `payoutFigures`): a card sub-order is in the balance from checkout, before the
 * buyer pays, so what may be paid out is `availableForPayoutCents` (the balance less the part awaiting card
 * payment) — the same limit `recordPayout` enforces with its 409. Nothing is subtracted here (rule 7).
 *
 *   hidden     the platform owes this supplier nothing (balance ≤ 0): a payout is not this supplier's action
 *   blocked    the platform owes, but ALL of it still awaits card payment: the button is shown disabled, with the
 *              reason in words next to it — a positive balance without a payout button would look like a bug
 *   available  a payout of at most `maxCents`
 */
export type PayoutOffer =
  | { state: "hidden" }
  | { state: "blocked" }
  | { state: "available"; maxCents: number };

export function payoutOffer(
  totals: Pick<LedgerTotals, "balanceCents" | "availableForPayoutCents">,
): PayoutOffer {
  if (totals.balanceCents <= 0) return { state: "hidden" };
  if (totals.availableForPayoutCents <= 0) return { state: "blocked" };
  return { state: "available", maxCents: totals.availableForPayoutCents };
}
