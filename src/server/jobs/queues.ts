/**
 * Job queues and their payloads (D2-B4, CLAUDE.md rule 11).
 *
 * One entry per queue. Adding a queue = add it here; the migrate entry creates every queue in this
 * list (createQueue is idempotent), and `enqueue()` only accepts names and payloads from here.
 *
 * Payloads carry IDs only — never names, amounts or e-mail bodies. The pg-boss tables have no RLS and
 * horeca_app may insert any job, so a processor treats its payload as untrusted input: it re-reads the
 * rows by ID and re-checks their state before doing anything.
 *
 * Planned (added by their own tasks): none at the moment.
 */
import { z } from "zod";

/** A gateway id (`evt_…`, `pay_…`): letters, digits, `_` and `-` only. */
const gatewayId = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/);

export const queues = {
  /** One e-mail. `template` picks the React Email template; the processor loads everything else by id. */
  "email.send": z.object({
    template: z.enum([
      "password-reset",
      "order-confirmation",
      "supplier-new-sub-order",
      // D8-B4: `id` = the contract (supplier_agreements.id).
      "agreement-requested",
      "agreement-decided",
      // D12-B1 part 4: `id` = the status change (sub_order_events.id).
      "sub-order-status-changed",
      // D16-B0: `id` = the new supplier owner's user id (the set-password link is read from `verification`).
      "supplier-invite",
      // S7-B1: `id` = the invited member's user id (the set-password link is read from `verification`).
      "member-invite",
    ]),
    id: z.string().min(1).max(64),
  }),
  /**
   * The three WebP sizes of one uploaded product image (D6-B1). Enqueued with the `product_images` row (D6-B0);
   * the processor re-reads the row, so the payload is only the id.
   */
  "image.resize": z.object({ imageId: z.uuid() }),
  /**
   * Removes the stored objects (original and sizes) of an image whose row was deleted (D6-B4). Enqueued in the same
   * transaction as the delete; the processor refuses to touch an image whose row still exists.
   */
  "image.purge": z.object({ imageId: z.uuid() }),
  /**
   * One phase of a supplier's CSV import (D6-B2): `validate` reads the file and writes the report, `import` (D6-B2b)
   * upserts the valid rows. It acts FOR the supplier: the processor reads the import row by id and builds the actor
   * from it (user + organization), re-checked against `member` — the payload carries no actor.
   */
  /**
   * Renders one pro-forma invoice to PDF and stores it (D13-B1). Enqueued by the checkout in the same transaction as the
   * invoice (D9-B1c); until D13-B1 the processor only logs. The processor re-reads the invoice row by id.
   */
  "invoice.render": z.strictObject({ invoiceId: z.uuid() }),
  /**
   * Sends one sub-order to its supplier's order API (D9-B1d). Enqueued by the checkout for direct sub-orders, by the
   * payment processing for paid platform ones (D11-B2); the processor re-reads the sub-order and its state.
   */
  "supplier.submit": z.strictObject({ subOrderId: z.uuid() }),
  /**
   * One signed gateway event (D11-B2c). Enqueued by the payment callback route after the signature check; processed by
   * the worker (`payment-event.ts`, D11-B2d), which dedupes on `eventId` and asks the gateway itself for the payment's
   * state — the job carries the two ids only, never the event's amount or status.
   */
  "payment.event": z.strictObject({
    eventId: gatewayId,
    paymentId: gatewayId,
  }),
  /**
   * Pays back what the gateway kept beyond what an order still owes (D12-B1 part 3). Enqueued in the same
   * transaction as the cancellation that left the order `refund_due`, and by the payment processing when a payment
   * succeeds for an order that is already `refund_due`. The processor recomputes the amount from the order and the
   * gateway, so a repeated or stale job refunds nothing twice.
   */
  "payment.refund": z.strictObject({ orderId: z.uuid() }),
  /**
   * One AI attribute suggestion (stretch S3, D17-B1). Enqueued with its `ai_requests` row in the same transaction; the
   * processor (`ai-suggest.ts`) re-reads the row and calls Claude only while it is still `pending` — the payload never
   * carries the description.
   */
  "ai.suggest": z.strictObject({ requestId: z.uuid() }),
  /**
   * One natural-language search interpretation (stretch S4, D18-B1). Enqueued with its `ai_requests` row in the same
   * transaction; the processor (`ai-search.ts`) re-reads the row like `ai.suggest` — the payload never carries the query.
   */
  "ai.search": z.strictObject({ requestId: z.uuid() }),
  "csv.import": z.object({
    importId: z.uuid(),
    phase: z.enum(["validate", "import"]),
  }),
  /**
   * Brings products in the search index up to date (D7-B1b). Names ONE of: a product; a supplier (all its products —
   * status or name changed); a category (all products below it — renamed). The processor re-reads Postgres and adds
   * or removes each product as it is NOW, so the payload cannot make anything visible that is not.
   */
  /**
   * Refreshes `product_stock` from the suppliers' stock APIs (D7-B3). Scheduled by the worker every 5 minutes; the
   * payload is empty — the processor asks every approved supplier about its active products.
   */
  "stock.sync": z.strictObject({}),
  /**
   * Cancels card parts not paid in time (D15-B0). Scheduled by the worker every 5 minutes; the payload is empty — the
   * processor finds the due orders itself and asks the gateway before it cancels anything.
   */
  "payment.expire": z.strictObject({}),
  /**
   * Rebuilds the Meilisearch product index from Postgres (mentor review D1). Scheduled by the worker every night; the
   * payload is empty. The same work as `pnpm search:reindex`: it repairs whatever a lost sync job left behind.
   */
  "search.reindex": z.strictObject({}),
  "search.sync": z.union([
    z.strictObject({ productId: z.uuid() }),
    z.strictObject({ supplierOrgId: z.string().min(1).max(64) }),
    z.strictObject({ categoryId: z.uuid() }),
  ]),
} as const;

export type QueueName = keyof typeof queues;
export type Payload<Q extends QueueName> = z.infer<(typeof queues)[Q]>;

export const QUEUE_NAMES = Object.keys(queues) as QueueName[];

/**
 * pg-boss retries of one payment event (D11-B2d): the processor throws when the gateway does not answer, so the job is
 * tried 5 more times, 30 seconds apart. Set by the callback route when it enqueues.
 */
export const PAYMENT_EVENT_RETRY = { retryLimit: 5, retryDelay: 30 } as const;

/** pg-boss retries of one refund (D12-B1): the processor throws when the gateway does not answer or refuses. */
export const PAYMENT_REFUND_RETRY = { retryLimit: 5, retryDelay: 60 } as const;

/**
 * pg-boss retries of one search sync (mentor review D1): Meilisearch down or restarting. 5 more tries, the wait growing
 * from 30 s (pg-boss's backoff, at most 10 minutes); the nightly reindex repairs anything still missing after that.
 */
export const SEARCH_SYNC_RETRY = {
  retryLimit: 5,
  retryDelay: 30,
  retryBackoff: true,
  retryDelayMax: 600,
} as const;

/**
 * pg-boss retries of one AI job (`ai.suggest`, `ai.search`): the processor throws only when the database fails (the
 * Claude client answers a failure code instead), so one more try 5 s later; the last attempt marks the row `failed`.
 * Somebody is waiting on the screen, so no long backoff.
 */
export const AI_JOB_RETRY = { retryLimit: 1, retryDelay: 5 } as const;

/** pg-boss retries of one supplier submission: 5 more tries, a minute apart; the last one marks it `failed`. */
export const SUPPLIER_SUBMIT_RETRY = { retryLimit: 5, retryDelay: 60 } as const;
