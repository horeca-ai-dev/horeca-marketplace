/**
 * The admin's ledger forms (D11-A2) — pure, no React: what the admin TYPES → the integers the Server Actions accept
 * (`src/server/actions/ledger.ts`), and what a failed action means for the admin.
 *
 * No float ever holds an amount or a rate (rule 7). Text becomes integer cents through `parseMoneyInput`
 * (number-input.ts: decimal comma, digits only, at most two decimals — string work, nothing is rounded). The limits
 * are the schemas' own (`src/lib/schemas/ledger.ts`), checked here only to say WHICH rule was broken next to the
 * field; Zod at the action's boundary and the domain check everything again.
 *
 * Two things here are not plain parsing, and Member B should know them:
 *   - `signedAdjustmentCents` turns the direction the admin chose IN WORDS into the adjustment's sign (a negation,
 *     not arithmetic on amounts): "U korist dobavljača" → +cents, "Na teret dobavljača" → −cents. Sign rule
 *     (schemas/ledger.ts): + = the platform owes the supplier more.
 *   - `parsePercentToBps` reads a percentage with `parseMoneyInput`: "8,5" % → 850 bps is the same ×100 on the text
 *     as "8,5" € → 850 cents.
 */
import {
  classifyActionResult,
  type ActionResultLike,
  type HandledFailure,
} from "@/lib/actions/classify";
import { parseMoneyInput } from "@/lib/number-input";
import { MAX_LEDGER_AMOUNT_CENTS } from "@/lib/schemas/ledger";
import type { EntryDirection } from "./ledger-view";

export type AmountError =
  "required" | "invalid" | "zero" | "tooLarge" | "aboveAvailable";

/**
 * "1.234,56" → 123456. An amount is typed without a sign: the form's words give the direction.
 *
 * `maxCents` is the payout's limit (#200): what may be paid out now, as the page last read it
 * (`availableForPayoutCents`). An amount above it is refused here with `aboveAvailable`, so the form does not offer
 * what the server will refuse; exactly the limit is allowed. The page may be stale either way, so `recordPayout`'s
 * own check under its lock (409) stays the real one.
 *
 * The commission payment's dialog passes what the supplier owes as `maxCents`. As with the payout, the server's own
 * check under its lock stays the real one (409 `COMMISSION_PAYMENT_EXCEEDS_DEBT`, issue #256).
 */
export function parseLedgerAmount(
  text: string,
  maxCents?: number,
): { ok: true; cents: number } | { ok: false; error: AmountError } {
  if (text.trim() === "") return { ok: false, error: "required" };
  const cents = parseMoneyInput(text);
  if (cents === null) return { ok: false, error: "invalid" };
  if (cents === 0) return { ok: false, error: "zero" };
  if (maxCents !== undefined && cents > maxCents)
    return { ok: false, error: "aboveAvailable" };
  if (cents > MAX_LEDGER_AMOUNT_CENTS) return { ok: false, error: "tooLarge" };
  return { ok: true, cents };
}

/**
 * Which text says an amount was refused (`adminLedger.fields.amount.*`). Over the limit, the two dialogs name
 * different limits: a payout what may be paid out now (`aboveAvailable`), a commission payment what the supplier
 * owes (`aboveOwed`). Every other rule reads the same in both.
 */
export function amountErrorKey(
  kind: "payout" | "commissionPayment",
  error: AmountError,
): AmountError | "aboveOwed" {
  return kind === "commissionPayment" && error === "aboveAvailable"
    ? "aboveOwed"
    : error;
}

/** The adjustment's two directions, in the order the form offers them. */
export const ADJUSTMENT_DIRECTIONS = [
  "credit",
  "debit",
] as const satisfies readonly EntryDirection[];

/** The chosen direction as the adjustment's sign: `credit` (in the supplier's favour) +, `debit` −. */
export function signedAdjustmentCents(
  direction: EntryDirection,
  cents: number,
): number {
  return direction === "credit" ? cents : -cents;
}

/** The largest rate: 100 % (`setDefaultCommissionRateSchema`). */
const MAX_RATE_BPS = 10_000;

export type RateError = "required" | "invalid" | "tooLarge";

/** A rate in percent, at most two decimals, an optional "%": "8" → 800, "8,5 %" → 850, "8,25" → 825 bps. */
export function parsePercentToBps(
  text: string,
): { ok: true; rateBps: number } | { ok: false; error: RateError } {
  if (text.trim() === "") return { ok: false, error: "required" };
  // parseMoneyInput would also accept "8 €": a rate is not an amount.
  if (text.includes("€")) return { ok: false, error: "invalid" };
  const rateBps = parseMoneyInput(text.replace("%", ""));
  if (rateBps === null) return { ok: false, error: "invalid" };
  if (rateBps > MAX_RATE_BPS) return { ok: false, error: "tooLarge" };
  return { ok: true, rateBps };
}

/** Basis points as a percentage without trailing zeros: 800 → "8", 850 → "8,5", 825 → "8,25", 5 → "0,05". */
export function percentText(rateBps: number): string {
  const digits = String(rateBps).padStart(3, "0");
  const fraction = digits.slice(-2).replace(/0+$/, "");
  return fraction ? `${digits.slice(0, -2)},${fraction}` : digits.slice(0, -2);
}

/** An optional text field (reference, note): trimmed, and left out when empty — the schemas refuse "". */
export function optionalText(text: string): string | undefined {
  return text.trim() || undefined;
}

/**
 * What a failed ledger action means. Catalogue keys only — the server's messages are English; the admin reads
 * Montenegrin. Every message is shown in the dialog the admin acted in.
 *
 *   no answer (network)              → generic
 *   Zod / VALIDATION                 → invalid
 *   NOT_FOUND                        → notFound   stale (the supplier is gone)
 *   FORBIDDEN                        → the shared "your role does not allow this" text
 *   CONFLICT PAYOUT_EXCEEDS_BALANCE  → its own text, at the amount field   stale (the balance on the page is old:
 *                                      somebody recorded a payout, or a sub-order was cancelled meanwhile)
 *   CONFLICT COMMISSION_PAYMENT_EXCEEDS_DEBT → its own text, at the amount field   stale (the debt on the page is
 *                                      old: somebody recorded a commission payment meanwhile; issue #256)
 *   CONFLICT without / other         → the shared "it changed meanwhile" message   stale
 *   UNAUTHENTICATED                  → the caller sends the user to the login page
 */
export type LedgerErrorKey =
  | `adminLedger.errors.${"generic" | "invalid" | "notFound"}`
  | "errors.forbidden.message"
  | `errors.conflict.reason.${AmountConflictReason}`
  | "errors.conflict.message";

export type LedgerActionFailure =
  | { kind: "unauthenticated" }
  | {
      kind: "failed";
      key: LedgerErrorKey;
      /** The page shows something that is no longer true: read it again. The dialog stays open with the message. */
      stale: boolean;
      /** The message belongs to this field, not to the form as a whole. */
      field?: "amount";
    };

type ActionErrorLike = { code: string; reason?: string };

/** The conflicts that refuse the AMOUNT: each has its own catalogue text, shown at the amount field. */
const AMOUNT_CONFLICT_REASONS = [
  "PAYOUT_EXCEEDS_BALANCE",
  "COMMISSION_PAYMENT_EXCEEDS_DEBT",
] as const;
type AmountConflictReason = (typeof AMOUNT_CONFLICT_REASONS)[number];

/** One failure (src/lib/actions/classify.ts) → the ledger dialog's message. Every code is a case: a new one fails lint. */
export function ledgerFailure(failure: HandledFailure): LedgerActionFailure {
  const failed = (key: LedgerErrorKey, stale = false) =>
    ({ kind: "failed", key, stale }) as const;
  switch (failure.code) {
    case "VALIDATION":
      return failed("adminLedger.errors.invalid");
    case "NOT_FOUND":
      return failed("adminLedger.errors.notFound", true);
    case "FORBIDDEN":
      return failed("errors.forbidden.message");
    case "CONFLICT": {
      const reason = AMOUNT_CONFLICT_REASONS.find((r) => r === failure.reason);
      return reason
        ? {
            ...failed(`errors.conflict.reason.${reason}`, true),
            field: "amount",
          }
        : failed("errors.conflict.message", true);
    }
    case "NETWORK":
    case "INTERNAL":
      return failed("adminLedger.errors.generic");
  }
}

export function mapLedgerActionError(
  result:
    { validationErrors?: unknown; serverError?: ActionErrorLike } | undefined,
): LedgerActionFailure {
  // The loose type above is what callers and tests pass; the classifier checks the code at run time.
  const outcome = classifyActionResult(
    result as ActionResultLike<unknown> | undefined,
  );
  // A result with data never reaches a map; the old code answered it like no answer.
  const failure = outcome.ok ? ({ code: "NETWORK" } as const) : outcome.failure;
  if (failure.code === "UNAUTHENTICATED") return { kind: "unauthenticated" };
  return ledgerFailure(failure);
}
