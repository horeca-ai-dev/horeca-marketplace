/**
 * LedgerKpis (DESIGN.md → Key layouts, "Admin commission"): the admin's four figures over ALL suppliers, in a plain
 * row separated by 1 px lines — no cards, no shadow. Each figure says in words whose money it is ("Platforma duguje
 * dobavljačima"), so no amount needs a sign.
 *
 * Formatting only: the four numbers are the domain's (`listSupplierBalances` → `kpis`, summed in money.ts
 * `ledgerKpis`). Proportional figures: the amounts stand side by side, they do not stack in a column (DESIGN.md →
 * Figures).
 *
 * The 1 px lines are the grid's gaps over a `--border` background, so they stay right when the row wraps to two
 * columns (below `xl`). `LedgerKpisSkeleton` is the same block while loading.
 *
 * No "use client": the admin's page is a Server Component.
 */
import { useTranslations } from "next-intl";
import { MoneyText } from "@/components/domain/money-text";
import { Skeleton } from "@/components/ui/skeleton";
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
        </div>
      ))}
    </div>
  );
}
