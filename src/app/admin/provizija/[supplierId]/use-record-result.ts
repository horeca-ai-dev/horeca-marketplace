"use client";

/**
 * What the admin's three record dialogs (payout, commission payment, adjustment — D11-A2) do with the answer of
 * their Server Action, in one place so they cannot differ:
 *
 * - **Recorded:** the dialog closes, a toast says what was recorded and the supplier's NEW balance in words (the
 *   domain's `balanceCents` after the entry — "Platforma duguje dobavljaču …" / "Stanje je izmireno: 0,00 €"), and
 *   the page is read again, so the balance sentence, the entries and which actions are offered are the server's.
 * - **Failed:** the message stays INSIDE the dialog, in Montenegrin (`mapLedgerActionError`). A payout above the
 *   balance (409 `PAYOUT_EXCEEDS_BALANCE`) and a commission payment above the debt (409
 *   `COMMISSION_PAYMENT_EXCEEDS_DEBT`) are shown at the amount field; the page is read again behind the dialog,
 *   so the balance the admin compares with is the current one. Nothing is checked against the balance here: the
 *   domain's check under its lock is the only one.
 * - No session any more: a full load of the login page.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { pageHeading } from "@/components/domain/focus-targets";
import { notify } from "@/components/domain/toaster";
import { focusAfterClose } from "@/components/ui/dialog";
import { loadPage } from "@/lib/auth/load-page";
import { formatMoney } from "@/lib/format";
import {
  mapLedgerActionError,
  type LedgerErrorKey,
} from "@/lib/ledger/ledger-form";
import { balanceStatement } from "@/lib/ledger/ledger-view";

export type RecordKind = "payout" | "commissionPayment" | "adjustment";

type RecordActionResult =
  | {
      data?: { balanceCents: number };
      validationErrors?: unknown;
      serverError?: { code: string; reason?: string };
    }
  | undefined;

export function useRecordResult(kind: RecordKind, close: () => void) {
  const t = useTranslations();
  const router = useRouter();
  const [formError, setFormError] = useState<LedgerErrorKey | null>(null);
  const [amountError, setAmountError] = useState<LedgerErrorKey | null>(null);

  /** Before every submit and every opening: yesterday's failure says nothing about this attempt. */
  function reset() {
    setFormError(null);
    setAmountError(null);
  }

  function settle(result: RecordActionResult) {
    if (result?.data) {
      const balance = balanceStatement(result.data.balanceCents);
      // A payout or commission payment that settles the balance removes or disables its own button.
      if (kind !== "adjustment") focusAfterClose(pageHeading);
      close();
      notify.success(
        t(`adminLedger.record.${kind}.done`, {
          balance: t(`adminLedger.balance.${balance.kind}`, {
            amount: formatMoney(BigInt(balance.amountCents)),
          }),
        }),
      );
      router.refresh();
      return;
    }
    const failure = mapLedgerActionError(result);
    if (failure.kind === "unauthenticated") {
      loadPage("/prijava");
      return;
    }
    if (failure.field === "amount") setAmountError(failure.key);
    else setFormError(failure.key);
    if (failure.stale) router.refresh();
  }

  return {
    /** A failure of the whole form, translated. */
    formError: formError ? t(formError) : undefined,
    /** The server's refusal of the amount (a payout above the balance, a commission payment above the debt), translated. */
    amountError: amountError ? t(amountError) : undefined,
    reset,
    settle,
  };
}
