/**
 * Stretch S5 tables (S5-B1, ADR 019; migration 0015): request for quote. Contract: `src/lib/schemas/rfq.ts`.
 *
 * - `rfq_requests`: ONE item in free text the buyer asks for; `open` → `closed`.
 * - `rfq_invitations`: the suppliers the buyer named (1–5, checked by the service); only they see the request.
 * - `rfq_quotes`: one quote per invited supplier, never edited by it; `submitted` → `accepted` | `rejected` (by the
 *   buyer). `expired` is derived from `valid_until`, never stored.
 * Accepting a quote places an order with `orders.source = 'rfq'` and `orders.rfq_quote_id` (one order per quote: a
 * unique index on orders).
 *
 * Copied at the time of writing (like an order's snapshots), because the other side may not read the source under
 * RLS: the buyer's legal name and the delivery city on the request (a supplier reads neither the buyer's locations nor
 * the profile of a buyer it has no contract with), the supplier's legal name on the invitation.
 *
 * The database itself guarantees the parties fit together (composite foreign keys): an invitation's buyer is its
 * request's buyer; a quote exists only for an invitation (same request, same supplier) and has the request's buyer.
 *
 * Owner org type · RLS (policies in migration 0015):
 *   rfq_requests     buyer    · read: the buyer, an INVITED supplier, the platform; insert: the buyer for its own
 *                              location; update (status, closed_at only): the buyer.
 *   rfq_invitations  buyer    · read: the buyer, the invited supplier (its own row), the platform; insert: the buyer
 *                              of the request, for an approved supplier; no update / delete.
 *   rfq_quotes       supplier · read: the supplier (its own), the buyer, the platform; insert: an invited supplier,
 *                              not suspended, while the request is open; update (status, decided_at only): the buyer.
 *   Worker: reads all three.
 */
import { sql } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  integer,
  pgEnum,
  pgSequence,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization, user } from "./auth";
import { productUnit } from "./catalogue";
import { buyerLocations } from "./identity";
import { cents, createdAt } from "./shared";

/** Same ceilings as the contract: `MAX_ORDER_QUANTITY`, `products.base_price_cents`, RFQ_LEAD_TIME_MAX_DAYS. */
const MAX_QUANTITY = 100_000;
const MAX_PRICE_CENTS = 100_000_000;
const MAX_LEAD_TIME_DAYS = 365;

export const rfqStatus = pgEnum("rfq_status", ["open", "closed"]);
export const rfqQuoteStatus = pgEnum("rfq_quote_status", [
  "submitted",
  "accepted",
  "rejected",
]);

/** `RFQ-2026-000001` (year + this sequence, zero-padded; gaps allowed, like orders). */
export const rfqNumberSeq = pgSequence("rfq_number_seq", { startWith: 1 });

export const rfqRequests = pgTable(
  "rfq_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    number: text("number").notNull().unique(),
    buyerOrgId: text("buyer_org_id")
      .notNull()
      .references(() => organization.id),
    createdByUserId: text("created_by_user_id")
      .notNull()
      .references(() => user.id),
    /** The buyer's legal name when it sent the request (shown to the invited suppliers). */
    buyerName: text("buyer_name").notNull(),
    deliveryLocationId: uuid("delivery_location_id")
      .notNull()
      .references(() => buyerLocations.id),
    /** The delivery location's city when the request was sent (the suppliers need it for their price). */
    deliveryCity: text("delivery_city").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    quantity: integer("quantity").notNull(),
    unit: productUnit("unit").notNull(),
    /** The last day suppliers may quote (Europe/Podgorica). */
    quotesDueOn: date("quotes_due_on").notNull(),
    status: rfqStatus("status").notNull().default("open"),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    // The pair the invitations and quotes refer to (composite foreign keys).
    uniqueIndex("rfq_requests_id_buyer_uq").on(t.id, t.buyerOrgId),
    check(
      "rfq_requests_values",
      sql`${t.quantity} BETWEEN 1 AND ${sql.raw(String(MAX_QUANTITY))} AND length(${t.title}) BETWEEN 1 AND 120`,
    ),
    check(
      "rfq_requests_closed",
      sql`(${t.status} = 'closed') = (${t.closedAt} IS NOT NULL)`,
    ),
  ],
);

export const rfqInvitations = pgTable(
  "rfq_invitations",
  {
    rfqId: uuid("rfq_id").notNull(),
    supplierOrgId: text("supplier_org_id")
      .notNull()
      .references(() => organization.id),
    buyerOrgId: text("buyer_org_id").notNull(),
    /** The supplier's legal name when it was invited (shown to the buyer, even if the supplier is suspended later). */
    supplierName: text("supplier_name").notNull(),
    invitedAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.rfqId, t.supplierOrgId] }),
    foreignKey({
      name: "rfq_invitations_request_buyer_fk",
      columns: [t.rfqId, t.buyerOrgId],
      foreignColumns: [rfqRequests.id, rfqRequests.buyerOrgId],
    }),
    check(
      "rfq_invitations_not_own",
      sql`${t.supplierOrgId} <> ${t.buyerOrgId}`,
    ),
  ],
);

export const rfqQuotes = pgTable(
  "rfq_quotes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    rfqId: uuid("rfq_id").notNull(),
    supplierOrgId: text("supplier_org_id").notNull(),
    buyerOrgId: text("buyer_org_id").notNull(),
    /** Net unit price in cents, for the request's unit. */
    unitPriceCents: cents("unit_price_cents").notNull(),
    vatRateBps: integer("vat_rate_bps").notNull(),
    leadTimeDays: integer("lead_time_days").notNull(),
    validUntil: date("valid_until").notNull(),
    note: text("note"),
    status: rfqQuoteStatus("status").notNull().default("submitted"),
    /** When the buyer accepted or rejected it (or closed the request). */
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    // One quote per invited supplier — and only for an invitation.
    uniqueIndex("rfq_quotes_rfq_supplier_uq").on(t.rfqId, t.supplierOrgId),
    foreignKey({
      name: "rfq_quotes_invitation_fk",
      columns: [t.rfqId, t.supplierOrgId],
      foreignColumns: [rfqInvitations.rfqId, rfqInvitations.supplierOrgId],
    }),
    foreignKey({
      name: "rfq_quotes_request_buyer_fk",
      columns: [t.rfqId, t.buyerOrgId],
      foreignColumns: [rfqRequests.id, rfqRequests.buyerOrgId],
    }),
    check(
      "rfq_quotes_values",
      sql`${t.unitPriceCents} BETWEEN 1 AND ${sql.raw(String(MAX_PRICE_CENTS))} AND ${t.vatRateBps} BETWEEN 0 AND 10000 AND ${t.leadTimeDays} BETWEEN 0 AND ${sql.raw(String(MAX_LEAD_TIME_DAYS))}`,
    ),
    check(
      "rfq_quotes_decided",
      sql`(${t.status} = 'submitted') = (${t.decidedAt} IS NULL)`,
    ),
  ],
);
