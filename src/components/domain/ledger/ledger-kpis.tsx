/**
 * LedgerKpis (DESIGN.md → Key layouts, "Admin commission"): the admin's four figures over ALL suppliers, in a plain
 * row separated by 1 px lines — no cards, no shadow. Each figure says in words whose money it is ("Platforma duguje
 * dobavljačima"), so no amount needs a sign.
 *
 * Formatting only: the four numbers are the domain's (`listSupplierBalances` → `kpis`, summed in money.ts
 * `ledgerKpis`). Proportional figures: the amounts stand side by side, they do not stack in a column (DESIGN.md →
 * Figures).
 *
 * Under "Platforma duguje dobavljačima", a secondary line (#246): „od toga čeka plaćanje karticom: 120,00 €" — the
 * part of that figure whose card orders are not paid yet, so not payable now (the domain's
 * `kpis.awaitingCardPaymentCents`). It is shown NEXT TO the figure and never subtracted from it: the figure stays the
 * sum of the table's positive balances. Here "od toga" is right (unlike on one supplier's balance, ledger-balance.tsx):
 * the domain defines it as a part of this figure. At 0 the text is left out, but its line stays (empty, hidden from
 * screen readers) and the skeleton reserves it too, so the cell has ONE height and nothing moves (DESIGN.md →
 * Skeletons).
 *
 * The 1 px lines are the grid's gaps over a `--border` background, so they stay right when the row wraps to two
 * columns (below `xl`). `LedgerKpisSkeleton` is the same block while loading.
 *
 * No "use client": the admin's page is a Server Component.
 */
import { useTranslations } from "next-intl";
import { MoneyText } from "@/components/domain/money-text";
import { Skeleton } from "@/components/ui/skeleton";
import { formatMoney } from "@/lib/format";
import type { SupplierBalancesPage } from "@/lib/schemas/ledger";

/** 32 px to the table below (PageHeader's spacing between sections). */
const ROW =
  "mb-8 grid grid-cols-1 gap-px border-y border-border bg-border md:grid-cols-2 xl:grid-cols-4";
const CELL = "flex flex-col gap-0.5 bg-background px-4 py-3";

/** Left to right: the two debts first (what the admin acts on), then the two running totals. */
const FIGURES = [
  ["owedToSuppliers", "owedToSuppliersCents"],
  ["owedBySuppliers", "owedBySuppliersCents"],
  ["commission", "commissionCents"],
  ["paidOut", "paidOutCents"],
] as const;

export function LedgerKpis({ kpis }: { kpis: SupplierBalancesPage["kpis"] }) {
  const t = useTranslations("adminLedger.kpis");
  return (
    <dl aria-label={t("label")} className={ROW}>
      {FIGURES.map(([label, field]) => (
        <div key={label} className={CELL}>
          <dt className="text-sm text-muted-foreground">{t(label)}</dt>
          <dd className="text-xl">
            <MoneyText cents={BigInt(kpis[field])} />
          </dd>
          {label === "owedToSuppliers" ? (
            kpis.awaitingCardPaymentCents > 0 ? (
              <dd
                data-slot="kpi-awaiting"
                className="text-sm text-muted-foreground"
              >
                {t("awaitingCardPayment", {
                  amount: formatMoney(BigInt(kpis.awaitingCardPaymentCents)),
                })}
              </dd>
            ) : (
              <dd aria-hidden="true" className="text-sm">
                &nbsp;
              </dd>
            )
          ) : null}
        </div>
      ))}
    </dl>
  );
}

/** The same block while loading: each line is a skeleton one line of its own text size high, so nothing shifts. */
export function LedgerKpisSkeleton() {
  return (
    <div className={ROW}>
      {FIGURES.map(([label]) => (
        <div key={label} className={CELL}>
          <Skeleton className="w-full max-w-40 text-sm">&nbsp;</Skeleton>
          <Skeleton className="w-24 text-xl">&nbsp;</Skeleton>
          {/* The awaiting line's height, without a bar: the line is usually empty. */}
          {label === "owedToSuppliers" ? (
            <span className="text-sm">&nbsp;</span>
          ) : null}
        </div>
      ))}
    </div>
  );
}
