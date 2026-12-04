/**
 * LedgerBalance (DESIGN.md → Components, Ledger): a supplier's balance as a sentence in words, never a bare + / −:
 * "Platforma Vam duguje 1.234,56 €", "Dugujete platformi 1.234,56 €" or "Stanje je izmireno: 0,00 €".
 *
 * `view` chooses who reads it. The supplier is addressed ("Vam"); the admin reads about a third party, from the
 * platform's side: "Platforma duguje dobavljaču 1.234,56 €" / "Dobavljač duguje platformi 1.234,56 €". The sign rule
 * is the same for both (ledger-view.ts): only the wording differs.
 *
 * Built from existing patterns only: a small muted label above one `text-xl` line, as the import report's figures
 * (import-report.tsx); the amount in the sentence is proportional (DESIGN.md → Figures: "the ledger balance
 * sentence"), formatted by formatMoney like every other amount inside a sentence. Formatting only — the balance is
 * the domain's (money.ts `ledgerTotals`).
 *
 * Under the sentence, always: "Čeka plaćanje karticom: 120,00 €" (#200) — the part of the balance that is booked
 * but not collected yet (the domain's `awaitingCardPaymentCents`: card sub-orders whose order is still unpaid). It is
 * shown also when it is 0,00 €, so the block has ONE height: the loading skeleton draws the same three lines and
 * nothing moves when the page arrives (DESIGN.md → Skeletons). It is not "of which": after an earlier payout the
 * awaiting part can be larger than the balance.
 *
 * `LEDGER_BALANCE_SKELETON` is its loading state at the same size, for loading.tsx.
 *
 * No "use client": a Server Component (the supplier's page, the admin's page of one supplier) can use it.
 */
import { useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/skeleton";
import { formatMoney } from "@/lib/format";
import { balanceStatement, type LedgerView } from "@/lib/ledger/ledger-view";

/** The block: label, the sentence, the awaiting line, 2 px apart; 32 px to the table below (PageHeader's spacing). */
const BLOCK = "mb-8 flex flex-col gap-0.5";

/** Both namespaces have the same keys: heading, platformOwes, supplierOwes, settled, awaiting. */
const NAMESPACE = {
  supplier: "supplierLedger.balance",
  admin: "adminLedger.balance",
} as const;

export function LedgerBalance({
  balanceCents,
  awaitingCardPaymentCents,
  view = "supplier",
}: {
  balanceCents: number;
  /** ≥ 0, as the domain gives it (`LedgerTotals`). */
  awaitingCardPaymentCents: number;
  view?: LedgerView;
}) {
  const t = useTranslations(NAMESPACE[view]);
  const { kind, amountCents } = balanceStatement(balanceCents);
  return (
    <section aria-labelledby="ledger-balance" className={BLOCK}>
      <h2 id="ledger-balance" className="text-sm text-muted-foreground">
        {t("heading")}
      </h2>
      <p className="text-xl">
        {t(kind, { amount: formatMoney(BigInt(amountCents)) })}
      </p>
      <p className="text-sm text-muted-foreground">
        {t("awaiting", {
          amount: formatMoney(BigInt(awaitingCardPaymentCents)),
        })}
      </p>
    </section>
  );
}

/** The same block while loading: each line is a skeleton one line of its own text size high, so nothing shifts. */
export function LedgerBalanceSkeleton() {
  return (
    <div className={BLOCK}>
      <Skeleton className="w-20 text-sm">&nbsp;</Skeleton>
      <Skeleton className="w-full max-w-96 text-xl">&nbsp;</Skeleton>
      <Skeleton className="w-full max-w-64 text-sm">&nbsp;</Skeleton>
    </div>
  );
}
