/**
 * Requests for quote (S5-A1 / S5-A2, ADR 019): what a failed RFQ action (create, close, quote, accept) means for
 * the screen. Pure, no React. Catalogue keys only — the server's messages are English; users read Montenegrin.
 *
 *   no answer (network), INTERNAL → generic
 *   VALIDATION from the schema    → invalid
 *   VALIDATION from the domain    → invalid + the field it names (the server's clock or settings disagree with
 *                                   the page: the last day, a supplier no longer approved, a VAT rate, valid until)
 *   NOT_FOUND                     → notFound, stale (the RFQ or quote is gone, or not this organization's)
 *   FORBIDDEN                     → forbidden
 *   CONFLICT with a known reason  → the reason's own text, stale (the page shows what is no longer true)
 *   CONFLICT otherwise            → the shared "it changed meanwhile" message, stale
 *   UNAUTHENTICATED               → never reaches this map: the submit hook sends the user to the login page
 *
 * `stale`: read the page again — the RFQ was closed, the quote decided, the contract ended, the location archived.
 */
import type { HandledFailure } from "@/lib/actions/classify";
import type { QuoteFieldErrors, RfqFieldErrors } from "./forms";

/** The reasons whose own catalogue text fits these screens as it is. */
const RFQ_CONFLICT_REASONS = [
  "RFQ_CLOSED",
  "RFQ_QUOTES_DUE_PASSED",
  "RFQ_QUOTE_ALREADY_SUBMITTED",
  "RFQ_QUOTE_NOT_OPEN",
  "RFQ_QUOTE_EXPIRED",
  // createOrder's own rules, which accepting a quote can meet (accept-quote.ts).
  "AGREEMENT_STATE_INVALID",
  "DELIVERY_LOCATION_ARCHIVED",
  "SAME_COMPANY",
] as const;
type RfqConflictReason = (typeof RFQ_CONFLICT_REASONS)[number];

export type RfqErrorKey =
  | `rfq.errors.${"generic" | "invalid" | "notFound" | "forbidden" | "suspended"}`
  | `errors.conflict.reason.${RfqConflictReason}`
  | "errors.conflict.message";

/** The fields the DOMAIN checks beyond the schemas, with the text each gets. */
export type RfqDomainFieldErrors = Pick<
  RfqFieldErrors,
  "quotesDueOn" | "supplierOrgIds"
> &
  Pick<QuoteFieldErrors, "vatRateBps" | "validUntil">;

const DOMAIN_FIELD_KEYS = {
  quotesDueOn: "rfq.form.errors.quotesDueOn.range",
  supplierOrgIds: "rfq.form.errors.suppliers.unavailable",
  vatRateBps: "rfq.quote.errors.vat.invalid",
  validUntil: "rfq.quote.errors.validUntil.range",
} as const satisfies Required<RfqDomainFieldErrors>;

export type RfqFailure = {
  /** The message of the whole form or dialog. */
  key: RfqErrorKey;
  fields: RfqDomainFieldErrors;
  stale: boolean;
};

/** One failure (src/lib/actions/classify.ts) → what the RFQ screen shows. Every code is a case: a new one fails lint. */
export function rfqFailure(failure: HandledFailure): RfqFailure {
  const failed = (
    key: RfqErrorKey,
    stale = false,
    fields: RfqDomainFieldErrors = {},
  ): RfqFailure => ({ key, fields, stale });
  switch (failure.code) {
    case "VALIDATION": {
      const fields: RfqDomainFieldErrors = {};
      if (failure.source === "domain") {
        if ("quotesDueOn" in failure.fieldErrors) {
          fields.quotesDueOn = DOMAIN_FIELD_KEYS.quotesDueOn;
        }
        if ("supplierOrgIds" in failure.fieldErrors) {
          fields.supplierOrgIds = DOMAIN_FIELD_KEYS.supplierOrgIds;
        }
        if ("vatRateBps" in failure.fieldErrors) {
          fields.vatRateBps = DOMAIN_FIELD_KEYS.vatRateBps;
        }
        if ("validUntil" in failure.fieldErrors) {
          fields.validUntil = DOMAIN_FIELD_KEYS.validUntil;
        }
      }
      return failed("rfq.errors.invalid", false, fields);
    }
    case "NOT_FOUND":
      return failed("rfq.errors.notFound", true);
    case "FORBIDDEN":
      return failed("rfq.errors.forbidden");
    case "CONFLICT": {
      // Its catalogue text speaks of the catalogue; a suspended supplier that quotes reads its own sentence.
      if (failure.reason === "SUPPLIER_SUSPENDED") {
        return failed("rfq.errors.suspended", true);
      }
      const reason = RFQ_CONFLICT_REASONS.find((r) => r === failure.reason);
      return failed(
        reason ? `errors.conflict.reason.${reason}` : "errors.conflict.message",
        true,
      );
    }
    // No answer (network), or an unexpected server error.
    case "NETWORK":
    case "INTERNAL":
      return failed("rfq.errors.generic");
  }
}
