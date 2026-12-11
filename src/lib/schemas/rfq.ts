/**
 * Contract of stretch S5 (S5-B1, ADR 019): request for quote (RFQ), for the buyer's RFQ screens and the supplier's
 * RFQ inbox (S5-A1) and the buyer's quote comparison (S5-A2). Not the same as a contract (decision 012 §3).
 *
 * - An **RFQ** is ONE item the buyer describes in free text (not a catalogue product): title, optional description,
 *   quantity, unit, the last day for quotes (`quotesDueOn`) and a delivery location. The buyer names 1–5 approved
 *   suppliers when sending it; only they ever see it (another organization's RFQ → NotFound). Any buyer member may
 *   send one. Status: `open` → `closed` (the buyer closes it, or accepting a quote closes it).
 * - A **quote** is one invited supplier's answer for the RFQ's quantity: net unit price, VAT rate, lead time in days,
 *   valid until (a date), an optional note. One quote per supplier and RFQ, never edited. Status: `submitted` →
 *   `accepted` | `rejected` (accepting one rejects the others). `expired` is NOT stored: a `submitted` quote whose
 *   `validUntil` has passed is shown as `expired` and cannot be accepted.
 * - **Accepting** a quote places an order like a checkout (`createOrder`, source `rfq`): one sub-order of that
 *   supplier with one line (no catalogue product, price source `rfq`, SKU = the RFQ number), in the mode the buyer
 *   chooses — `direct` only under an active contract with that supplier, otherwise `platform` (then the card payment
 *   starts, as after a checkout). Commission, ledger and pro-forma as for every order.
 *
 * Dates are ISO `YYYY-MM-DD` in the calendar of Europe/Podgorica; both ends included. The services check them
 * against today's date (`quotesDueOn` today … +RFQ_QUOTES_DUE_MAX_DAYS, `validUntil` today …
 * +RFQ_QUOTE_VALID_MAX_DAYS) and answer Validation with `fieldErrors` on that field. Money is integer cents, net of
 * VAT (rule 7). Validation messages are English: the screen shows its own Montenegrin text per field.
 */
import { z } from "zod";
import type { PurchaseMode } from "./checkout";
import { PURCHASE_MODES } from "./checkout";
import { MAX_ORDER_QUANTITY, PRODUCT_UNITS } from "./product";

export type RfqUnit = (typeof PRODUCT_UNITS)[number];

/** A buyer invites at least one and at most this many suppliers to one RFQ. */
export const RFQ_MAX_SUPPLIERS = 5;
export const RFQ_TITLE_MAX = 120;
export const RFQ_DESCRIPTION_MAX = 2000;
export const RFQ_NOTE_MAX = 1000;
/** `quotesDueOn` is today at the earliest and at most this many days ahead. */
export const RFQ_QUOTES_DUE_MAX_DAYS = 60;
/** A quote's `validUntil` is today at the earliest and at most this many days ahead. */
export const RFQ_QUOTE_VALID_MAX_DAYS = 90;
export const RFQ_LEAD_TIME_MAX_DAYS = 365;

export const RFQ_STATUSES = ["open", "closed"] as const;
export type RfqStatus = (typeof RFQ_STATUSES)[number];

/** Stored statuses of a quote. */
export const RFQ_QUOTE_STATUSES = [
  "submitted",
  "accepted",
  "rejected",
] as const;
export type RfqQuoteStatus = (typeof RFQ_QUOTE_STATUSES)[number];
/** What the screens show: the stored status, or `expired` for a `submitted` quote past its `validUntil`. */
export type RfqQuoteState = RfqQuoteStatus | "expired";

/** Same ceiling as `products.base_price_cents`. */
const unitPriceCents = z.number().int().min(1).max(100_000_000);

// ───────────────────────── inputs ─────────────────────────

/** The buyer sends an RFQ to the suppliers it names (`listRfqSuppliers` lists those it may name). */
export const createRfqSchema = z.strictObject({
  title: z.string().trim().min(1).max(RFQ_TITLE_MAX),
  description: z.string().trim().max(RFQ_DESCRIPTION_MAX).optional(),
  quantity: z.number().int().min(1).max(MAX_ORDER_QUANTITY),
  unit: z.enum(PRODUCT_UNITS),
  /** The last day suppliers may quote. */
  quotesDueOn: z.iso.date(),
  /** One of the buyer's own, not archived delivery locations. */
  deliveryLocationId: z.uuid(),
  /** Approved suppliers (organization ids from `listRfqSuppliers`); each at most once. */
  supplierOrgIds: z
    .array(z.string().min(1).max(64))
    .min(1)
    .max(RFQ_MAX_SUPPLIERS)
    .refine((ids) => new Set(ids).size === ids.length, {
      message: "The same supplier is named twice.",
    }),
});
export type CreateRfqInput = z.input<typeof createRfqSchema>;

/** The buyer closes its own `open` RFQ: no more quotes, none can be accepted. */
export const closeRfqSchema = z.strictObject({ rfqId: z.uuid() });
export type CloseRfqInput = z.input<typeof closeRfqSchema>;

export const getRfqSchema = z.strictObject({ rfqId: z.uuid() });
export type GetRfqInput = z.input<typeof getRfqSchema>;

/** The buyer's own RFQs, the supplier's inbox (RFQs it is invited to), or every RFQ (platform). Newest first. */
export const listRfqsSchema = z.strictObject({
  status: z.enum(RFQ_STATUSES).optional(),
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(25),
});
export type ListRfqsInput = z.input<typeof listRfqsSchema>;

/** An invited supplier quotes an `open` RFQ, on or before its `quotesDueOn`. Once per RFQ. */
export const submitRfqQuoteSchema = z.strictObject({
  rfqId: z.uuid(),
  /** Net unit price for the RFQ's unit. */
  unitPriceCents,
  /** Basis points (2100 = 21 %); the service checks it against `settings.vat_rates_bps`. */
  vatRateBps: z.number().int().min(0).max(10_000),
  leadTimeDays: z.number().int().min(0).max(RFQ_LEAD_TIME_MAX_DAYS),
  validUntil: z.iso.date(),
  note: z.string().trim().max(RFQ_NOTE_MAX).optional(),
});
export type SubmitRfqQuoteInput = z.input<typeof submitRfqQuoteSchema>;

/**
 * The buyer accepts a `submitted`, not expired quote of its own `open` RFQ and orders it in the chosen mode. A second
 * accept (a double click) answers 409 `RFQ_QUOTE_NOT_OPEN` — the order exists once (its key is the quote).
 */
export const acceptRfqQuoteSchema = z.strictObject({
  quoteId: z.uuid(),
  mode: z.enum(PURCHASE_MODES),
});
export type AcceptRfqQuoteInput = z.input<typeof acceptRfqQuoteSchema>;

// ───────────────────────── results ─────────────────────────

/** A supplier the buyer may invite: approved, not suspended. `hasActiveContract` = `direct` would be possible. */
export type RfqSupplierOption = {
  orgId: string;
  name: string;
  hasActiveContract: boolean;
};

export type RfqQuoteView = {
  id: string;
  rfqId: string;
  supplierOrgId: string;
  supplierName: string;
  unitPriceCents: number;
  vatRateBps: number;
  /** The RFQ's quantity; the amounts are for all of it (money.ts, per line). */
  quantity: number;
  netCents: number;
  vatCents: number;
  grossCents: number;
  leadTimeDays: number;
  validUntil: string;
  note: string | null;
  state: RfqQuoteState;
  submittedAt: string;
  /**
   * The modes the buyer may accept this quote in today: `platform` always, plus `direct` under an active contract
   * with this supplier. Empty unless the viewer is the buyer and the quote can be accepted (RFQ `open`, quote
   * `submitted`, not expired).
   */
  acceptModes: PurchaseMode[];
};

/** An invited supplier, as the buyer and the platform see it (a supplier never sees the others). `name` = when invited. */
export type RfqInvitedSupplier = {
  orgId: string;
  name: string;
  /** It has sent its quote. */
  quoted: boolean;
};

/** One row of a list. */
export type RfqSummary = {
  id: string;
  /** `RFQ-2026-000001` (year + a sequence, gaps allowed). Also the SKU of the order line. */
  number: string;
  title: string;
  quantity: number;
  unit: RfqUnit;
  quotesDueOn: string;
  status: RfqStatus;
  /** `open` and `quotesDueOn` not passed: suppliers may still quote. */
  acceptingQuotes: boolean;
  /** The buyer's legal name when it sent the RFQ (a copy: the supplier's inbox and the platform show it). */
  buyerName: string;
  /** Buyer / platform: all quotes received; supplier: 1 if it has quoted, else 0. */
  quoteCount: number;
  createdAt: string;
};

/**
 * One RFQ. The buyer and the platform see every invited supplier and every quote; an invited supplier sees no other
 * supplier, only its own quote (or none yet). `order` = the order placed from the accepted quote (buyer and platform;
 * the supplier finds its sub-order in its sub-order list).
 */
export type RfqDetail = RfqSummary & {
  description: string | null;
  /** The city of the delivery location (every viewer — the supplier needs it for its price). */
  deliveryCity: string;
  /** The buyer's location id (buyer and platform; `null` for a supplier). */
  deliveryLocationId: string | null;
  invitedSuppliers: RfqInvitedSupplier[];
  quotes: RfqQuoteView[];
  order: { id: string; number: string } | null;
};

export type RfqPage = {
  items: RfqSummary[];
  total: number;
  page: number;
  pageSize: number;
};
