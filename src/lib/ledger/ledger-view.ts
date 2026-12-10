/**
 * The supplier's ledger screen (D11-A1) in words — pure, no React. DESIGN.md → Ledger: the balance and every entry
 * state their direction in words, never as a bare + / −.
 *
 * Sign (src/lib/schemas/ledger.ts, money-rules.md §4): **+ = the platform owes the supplier more.** So
 *   balance > 0 → "Platforma Vam duguje X", balance < 0 → "Dugujete platformi X", 0 → "Stanje je izmireno: 0,00 €";
 *   entry > 0 → "U Vašu korist", entry < 0 → "Na Vaš teret".
 * The direction comes from the SIGN, never from the entry type: an adjustment goes either way.
 *
 * Formatting only: the amounts here are the absolute values of numbers the domain computed (money.ts); nothing is
 * added up here (rule 7).
 */
type SearchParams = Record<string, string | string[] | undefined>;

export const LEDGER_PAGE_SIZE = 25;

/**
 * Who reads a ledger: the `supplier` its own (addressed as "Vi"), or the platform `admin` one supplier's (D11-A2).
 * The numbers and the sign rule are the same; only the wording differs ("U Vašu korist" / "U korist dobavljača").
 */
export type LedgerView = "supplier" | "admin";

export type BalanceStatement = {
  kind: "platformOwes" | "supplierOwes" | "settled";
  /** Always ≥ 0: the direction is in `kind`. */
  amountCents: number;
};

export function balanceStatement(balanceCents: number): BalanceStatement {
  if (balanceCents > 0)
    return { kind: "platformOwes", amountCents: balanceCents };
  if (balanceCents < 0)
    return { kind: "supplierOwes", amountCents: -balanceCents };
  return { kind: "settled", amountCents: 0 };
}

/**
 * Which of the two amount columns an entry goes in: `credit` "U Vašu korist" (the platform owes the supplier more,
 * or the supplier owes less), `debit` "Na Vaš teret" (the opposite). A 0 entry (a commission at a 0 bps rate) is
 * neither in the supplier's favour nor against it; it is shown under "Na Vaš teret" with 0,00 €, like the commission
 * entries it belongs with.
 */
export type EntryDirection = "credit" | "debit";

export function entryDirection(amountCents: number): EntryDirection {
  return amountCents > 0 ? "credit" : "debit";
}

/**
 * The "Napomena" cell of an entry: the platform's own note, or `null` when there is nothing to add to the row.
 *   - A sub-order entry (sale, commission and their reversals) has none: its stored description only repeats the type
 *     and the number, and a cancellation by the worker (`app.system_cancel_sub_order`) stores an ENGLISH system text
 *     ("sale reversed: …") that users must never read. The type column, translated, says what the entry is.
 *   - A payout or a commission payment recorded without a note is stored under its type's name ("Isplata"): the type
 *     column says that already.
 * `typeLabel` is the entry type as the screen shows it.
 */
export function entryNote(
  entry: { subOrderId: string | null; description: string },
  typeLabel: string,
): string | null {
  if (entry.subOrderId || entry.description === typeLabel) return null;
  return entry.description;
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * The URL of /dobavljac/finansije → the input of `getOwnLedger`: only `?page=<n>`. A URL is typed by hand or shared, so a
 * bad page is page 1, never a 422 page. The domain validates the input again.
 */
export function readLedgerQuery(params: SearchParams): {
  page: number;
  pageSize: number;
} {
  const pageNumber = Number(first(params.page));
  const page =
    Number.isSafeInteger(pageNumber) && pageNumber > 1 ? pageNumber : 1;
  return { page, pageSize: LEDGER_PAGE_SIZE };
}
