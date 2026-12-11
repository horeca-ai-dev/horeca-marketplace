/**
 * The side panel's content for one contract (D12-A3; matrix: agreement.view), the same on both sides — the page
 * passes the other party's name as the panel's title. Presentational and read-only: it shows exactly what
 * `getAgreement` answers — the status, when it was requested, decided and ended, the payment term, and both notes IN
 * FULL (the supplier's table cuts the buyer's note to one line; nothing is readable only on hover). The actions stay
 * in the table's row (accept / reject / end): the panel has none.
 *
 * Same layout as the order panels (a fact list, then bordered sections). No "use client": the page renders it on the
 * server as the SidePanel's children.
 */
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { formatDate, formatTime } from "@/lib/format";
import type { AgreementRecord } from "@/lib/schemas/agreement";

const FACT_ROW = "flex flex-wrap items-center gap-x-2 gap-y-1";
const SECTION = "flex flex-col gap-2 border-t border-border pt-4";
const NOTE = "break-words whitespace-pre-line";

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={FACT_ROW}>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 wrap-anywhere">{children}</dd>
    </div>
  );
}

export function ContractPanel({ contract }: { contract: AgreementRecord }) {
  const p = useTranslations("agreements.list.panel");
  const at = (iso: string) => {
    const date = new Date(iso);
    return p("at", { date: formatDate(date), time: formatTime(date) });
  };

  return (
    <div
      data-slot="contract-panel"
      data-status={contract.status}
      className="flex flex-col gap-4 text-sm"
    >
      <dl className="flex flex-col gap-2">
        <Fact label={p("status")}>
          <StatusBadge entity="contract" status={contract.status} />
        </Fact>
        <Fact label={p("requested")}>{at(contract.requestedAt)}</Fact>
        {contract.decidedAt ? (
          <Fact label={p("decided")}>{at(contract.decidedAt)}</Fact>
        ) : null}
        {contract.endedAt ? (
          <Fact label={p("ended")}>{at(contract.endedAt)}</Fact>
        ) : null}
        {contract.status === "active" || contract.status === "ended" ? (
          <Fact label={p("term")}>
            {contract.paymentTermDays === null
              ? p("termNone")
              : p("termDays", { days: contract.paymentTermDays })}
          </Fact>
        ) : null}
      </dl>

      <section aria-labelledby="contract-buyer-note" className={SECTION}>
        <h3 id="contract-buyer-note" className="text-base font-medium">
          {p("buyerNote")}
        </h3>
        {contract.buyerNote ? (
          <p className={NOTE}>{contract.buyerNote}</p>
        ) : (
          <p className="text-muted-foreground">{p("noNote")}</p>
        )}
      </section>

      {contract.decidedAt ? (
        <section aria-labelledby="contract-supplier-note" className={SECTION}>
          <h3 id="contract-supplier-note" className="text-base font-medium">
            {p("supplierNote")}
          </h3>
          {contract.supplierNote ? (
            <p className={NOTE}>{contract.supplierNote}</p>
          ) : (
            <p className="text-muted-foreground">{p("noNote")}</p>
          )}
        </section>
      ) : null}
    </div>
  );
}
