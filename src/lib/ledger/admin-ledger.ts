/**
 * The admin's commission & ledgers screens (D11-A2) — pure, no React: where they live and how an overview row states
 * a supplier's balance. The sign rule and the words are ledger-view.ts's (`balanceStatement`); nothing is added up
 * here (rule 7) — every amount is the domain's (`listSupplierBalances`, `getSupplierLedger`).
 */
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
