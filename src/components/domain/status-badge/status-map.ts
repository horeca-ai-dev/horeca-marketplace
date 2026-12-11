/**
 * Every status the UI shows → its badge tone (DESIGN.md → Badges). The label is always the catalogue
 * key `status.<entity>.<value>` (messages/sr-Latn-ME.json), so the map only decides the tone.
 *
 * The value types come from the Drizzle enums (type-only imports: nothing from the server is bundled).
 * status-map.test.ts fails when an enum gains a value that has no entry here, when an entry has no
 * catalogue text, or when a value is listed here that the enum does not have.
 */
import type {
  importStatus,
  orgStatus,
  orderPaymentStatus,
  orderStatus,
  productStatus,
  purchaseMode,
  subOrderStatus,
  supplierSubmission,
} from "@/server/db/schema";
import type { MemberState } from "@/lib/schemas/member";
import {
  RFQ_STATUSES,
  type RfqQuoteState,
  type RfqStatus,
} from "@/lib/schemas/rfq";
import { STOCK_BADGES } from "@/lib/schemas/search";

type EnumValue<T extends { enumValues: readonly string[] }> =
  T["enumValues"][number];

/*
 * TODO(D5 second migration — supplier_agreements, payments, product_stock): these three tables do not
 * exist yet. Their values are typed here from decision 012 / APPLIED.md §4; when the migration lands,
 * replace each array with the pgEnum's `enumValues` (like the entities above) so the test checks them
 * against the schema too.
 */
/** supplier_agreements.status (012 §3). */
export const CONTRACT_STATUSES = [
  "requested",
  "active",
  "rejected",
  "ended",
] as const;
/** payments.status (012 §6, APPLIED.md §4), plus `refunded`: shown when payments.refunded_cents > 0. */
export const CARD_PAYMENT_STATUSES = [
  "created",
  "pending",
  "succeeded",
  "failed",
  "cancelled",
  "expired",
  "refunded",
] as const;
/**
 * Derived for display from product_stock (012 §7). The values are the catalogue contract's own list
 * (`STOCK_BADGES`), not a copy: a new value there fails the type check of STATUS_MAP below.
 */
export const STOCK_STATUSES = STOCK_BADGES;
/**
 * A company member's state (S7, ADR 020): derived by `listMembers`, not stored — so there is no enum to read. The
 * contract's `MemberState` types the list: a state it gains fails the type check of STATUS_MAP below.
 */
export const MEMBER_STATES = [
  "active",
  "invited",
  "expired",
] as const satisfies readonly MemberState[];

/** rfq_requests.status (stretch S5, ADR 019): the contract's own list. */
export { RFQ_STATUSES };
/**
 * A quote as the screens show it (ADR 019): the three stored statuses plus `expired`, which is derived (a
 * `submitted` quote past its last valid day) — so the contract's `RfqQuoteState` types the list, not the enum.
 */
export const RFQ_QUOTE_STATES = [
  "submitted",
  "accepted",
  "rejected",
  "expired",
] as const satisfies readonly RfqQuoteState[];

export const TONES = [
  "positive",
  "attention",
  "negative",
  "neutral",
  "progress",
] as const;
export type Tone = (typeof TONES)[number];

/** `hidden`: the status exists but is not shown (an order with nothing to pay to the platform). */
export type StatusEntry = { tone: Tone } | { hidden: true };

type Values = {
  subOrder: EnumValue<typeof subOrderStatus>;
  order: EnumValue<typeof orderStatus>;
  orderPayment: EnumValue<typeof orderPaymentStatus>;
  cardPayment: (typeof CARD_PAYMENT_STATUSES)[number];
  contract: (typeof CONTRACT_STATUSES)[number];
  purchaseMode: EnumValue<typeof purchaseMode>;
  submission: EnumValue<typeof supplierSubmission>;
  product: EnumValue<typeof productStatus>;
  supplier: EnumValue<typeof orgStatus>;
  stock: (typeof STOCK_STATUSES)[number];
  csvImport: EnumValue<typeof importStatus>;
  member: MemberState;
  rfq: RfqStatus;
  rfqQuote: RfqQuoteState;
};

export type StatusEntity = keyof Values;
export type StatusValue<E extends StatusEntity> = Values[E];

export const STATUS_MAP = {
  subOrder: {
    pending: { tone: "attention" },
    confirmed: { tone: "progress" },
    shipped: { tone: "progress" },
    delivered: { tone: "positive" },
    cancelled: { tone: "negative" },
  },
  order: {
    in_progress: { tone: "progress" },
    completed: { tone: "positive" },
    cancelled: { tone: "negative" },
  },
  orderPayment: {
    unpaid: { tone: "attention" },
    paid: { tone: "positive" },
    refund_due: { tone: "attention" },
    not_applicable: { hidden: true }, // direct-only orders: nothing is due to the platform
  },
  cardPayment: {
    created: { tone: "attention" },
    pending: { tone: "attention" },
    succeeded: { tone: "positive" },
    failed: { tone: "negative" },
    cancelled: { tone: "negative" },
    expired: { tone: "negative" },
    refunded: { tone: "neutral" }, // label takes {amount}
  },
  contract: {
    requested: { tone: "attention" },
    active: { tone: "positive" },
    rejected: { tone: "negative" },
    ended: { tone: "neutral" },
  },
  purchaseMode: {
    direct: { tone: "neutral" },
    platform: { tone: "neutral" },
  },
  submission: {
    pending: { tone: "neutral" },
    accepted: { tone: "positive" },
    rejected: { tone: "negative" },
    failed: { tone: "negative" },
  },
  product: {
    draft: { tone: "neutral" },
    active: { tone: "positive" },
    archived: { tone: "neutral" },
  },
  // Suppliers are created approved by the admin (012); pending / rejected exist in the enum only.
  supplier: {
    pending: { tone: "attention" },
    approved: { tone: "positive" },
    rejected: { tone: "negative" },
    suspended: { tone: "negative" },
  },
  stock: {
    in_stock: { tone: "positive" },
    // Low stock can still be bought; out of stock blocks the add button, like the other negative states.
    low_stock: { tone: "attention" },
    out_of_stock: { tone: "negative" },
    unknown: { tone: "neutral" },
  },
  // The worker is busy (progress) until the report waits for the supplier (attention): confirm or cancel.
  csvImport: {
    uploaded: { tone: "progress" },
    validating: { tone: "progress" },
    validated: { tone: "attention" },
    importing: { tone: "progress" },
    completed: { tone: "positive" },
    failed: { tone: "negative" },
    cancelled: { tone: "neutral" },
  },
  // Invited waits for the person (attention); an expired link waits for nobody until the owner invites again.
  member: {
    active: { tone: "positive" },
    invited: { tone: "attention" },
    expired: { tone: "neutral" },
  },
  // Open = quotes may still come (progress); closed = nothing more happens here.
  rfq: {
    open: { tone: "progress" },
    closed: { tone: "neutral" },
  },
  // Submitted waits for the buyer; an expired quote can no longer be accepted but was never refused (neutral).
  rfqQuote: {
    submitted: { tone: "progress" },
    accepted: { tone: "positive" },
    rejected: { tone: "negative" },
    expired: { tone: "neutral" },
  },
} as const satisfies {
  [E in StatusEntity]: Record<StatusValue<E>, StatusEntry>;
};
