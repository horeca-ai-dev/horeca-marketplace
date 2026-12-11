/**
 * Typed domain errors (D2-B3, CLAUDE.md rules 6 and 16).
 *
 * Domain code throws these; the edges translate them:
 *   Server Actions → { code, message, fieldErrors? }   (src/server/actions/safe-action.ts)
 *   route handlers → application/problem+json with `status`
 *
 * Which one to throw (permission-matrix.md):
 *   another organization's resource or area      → NotFound (404, never 403 — do not reveal it exists)
 *   own organization's resource, role may not    → Forbidden (403)
 *   own resource in the wrong status             → Conflict (409) with a message the user can read
 *   invalid input                                → Validation (422) with field errors
 *
 * Messages are shown to the user: plain words, no internal IDs, no SQL.
 */
export type DomainErrorCode =
  "UNAUTHENTICATED" | "NOT_FOUND" | "FORBIDDEN" | "CONFLICT" | "VALIDATION";

export abstract class DomainError extends Error {
  abstract readonly code: DomainErrorCode;
  abstract readonly status: 401 | 403 | 404 | 409 | 422;
}

/** No session, or the session has no valid organization. Not in the matrix — it is the auth layer's. */
export class Unauthenticated extends DomainError {
  readonly code = "UNAUTHENTICATED";
  readonly status = 401;
  constructor(message = "Please log in.") {
    super(message);
    this.name = "Unauthenticated";
  }
}

export class NotFound extends DomainError {
  readonly code = "NOT_FOUND";
  readonly status = 404;
  constructor(message = "Not found.") {
    super(message);
    this.name = "NotFound";
  }
}

export class Forbidden extends DomainError {
  readonly code = "FORBIDDEN";
  readonly status = 403;
  constructor(message = "You are not allowed to do this.") {
    super(message);
    this.name = "Forbidden";
  }
}

/**
 * A stable, machine-readable cause of a 409, for the client to branch on (a field to mark, a redirect)
 * without matching the English message. Add a value only when a client has to react differently to it.
 */
export const CONFLICT_REASONS = [
  "TAX_ID_TAKEN",
  "EMAIL_TAKEN",
  "ALREADY_HAS_COMPANY",
  "SKU_TAKEN",
  "DEFAULT_LOCATION_ARCHIVE",
  /** The supplier is suspended: its catalogue is read-only (products, images, status changes). */
  "SUPPLIER_SUSPENDED",
  /** The product's current status does not allow this change (product-status.ts). */
  "PRODUCT_STATUS_INVALID",
  /** The supplier already has a CSV import that has not finished (one active import per supplier). */
  "CSV_IMPORT_IN_PROGRESS",
  /** The CSV import is in a state that does not allow this (cancel a running import, confirm one not validated). */
  "CSV_IMPORT_STATE_INVALID",
  /** The images of the product changed while the supplier was reordering them (an upload, a delete): reload. */
  "IMAGES_CHANGED",
  /** The buyer already has a `requested` or `active` contract with this supplier (one open contract per pair). */
  "AGREEMENT_ALREADY_OPEN",
  /** The contract's current status does not allow this (accept / reject a decided one, end one that is not active). */
  "AGREEMENT_STATE_INVALID",
  /** The chosen delivery location was archived in the meantime (checkout). */
  "DELIVERY_LOCATION_ARCHIVED",
  /** The buyer and the supplier are the same company (same tax ID, decision 3): no order to oneself. */
  "SAME_COMPANY",
  /**
   * A payout larger than what may be paid out now: the supplier's current balance (decided 02.12.2026; D11-B1) less
   * the part still awaiting card payment (03.12.2026, #200).
   */
  "PAYOUT_EXCEEDS_BALANCE",
  /** A commission payment larger than what the supplier owes now (−balance; issue #256). */
  "COMMISSION_PAYMENT_EXCEEDS_DEBT",
  /** "Platite" on an order with nothing left to pay by card: already paid, no platform part, or all of it cancelled. */
  "NOTHING_TO_PAY",
  /**
   * The sub-order's status does not allow this change for this side (sub-order-machine.ts) — or it changed while the
   * request ran (another tab, the other party, the worker): reload.
   */
  "SUB_ORDER_STATUS_INVALID",
  /** M2 (012 §4): a platform sub-order ships only after its order is paid. */
  "SUB_ORDER_NOT_PAID",
  /** The buyer cancels a card sub-order while a card payment of the order is still open (created / pending). */
  "PAYMENT_PENDING",
  /**
   * A sub-category under a category that has products (any status — an archived one can be restored): products live
   * on leaf categories only (D14-A3).
   */
  "CATEGORY_HAS_PRODUCTS",
  /** A sibling already has this name (case ignored) — a new category or a rename (D14-A3). */
  "CATEGORY_NAME_TAKEN",
  /** A new category under a deactivated one: it would be hidden from the start (D14-A3). */
  "CATEGORY_INACTIVE",
  /** AI features are switched off (`AI_ENABLED=false`): the form offers no AI suggestion (stretch S3). */
  "AI_DISABLED",
  /** The supplier asked for too many AI suggestions in the last hour (stretch S3). */
  "AI_RATE_LIMITED",
  /** The platform's AI cost cap for today is used up (stretch S3). */
  "AI_DAILY_CAP_REACHED",
  /** A buyer price for a buyer the supplier has no ACTIVE contract with (stretch S1, ADR 017). */
  "BUYER_PRICE_AGREEMENT_REQUIRED",
  /** The new buyer price's period overlaps another one of the same product and buyer (stretch S1). */
  "BUYER_PRICE_OVERLAP",
  /** The RFQ is closed: no more quotes, none can be accepted (stretch S5, ADR 019). */
  "RFQ_CLOSED",
  /** The RFQ's last day for quotes has passed (stretch S5). */
  "RFQ_QUOTES_DUE_PASSED",
  /** This supplier has already quoted this RFQ — one quote per supplier, never edited (stretch S5). */
  "RFQ_QUOTE_ALREADY_SUBMITTED",
  /** The quote is no longer `submitted`: accepted already (a second click) or rejected (stretch S5). */
  "RFQ_QUOTE_NOT_OPEN",
  /** The quote's `validUntil` has passed (stretch S5). */
  "RFQ_QUOTE_EXPIRED",
  /** The invited person has set a password already: an active member, not an invitation (S7, ADR 020). */
  "MEMBER_ALREADY_ACTIVE",
] as const;
export type ConflictReason = (typeof CONFLICT_REASONS)[number];

export class Conflict extends DomainError {
  readonly code = "CONFLICT";
  readonly status = 409;
  readonly reason?: ConflictReason;
  constructor(message: string, options?: { reason?: ConflictReason }) {
    super(message);
    this.name = "Conflict";
    this.reason = options?.reason;
  }
}

export type FieldErrors = Record<string, string[]>;

export class Validation extends DomainError {
  readonly code = "VALIDATION";
  readonly status = 422;
  constructor(
    message = "Please check the highlighted fields.",
    readonly fieldErrors: FieldErrors = {},
  ) {
    super(message);
    this.name = "Validation";
  }
}
