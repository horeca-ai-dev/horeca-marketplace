# 015 — A declined card payment keeps the gateway's reason (`payments.failure_code`)

Date 06.12.2026 · Author @MarkoBojich with Claude · **Status: accepted** · D16-B1 (issue 274) · Decided by Marko (option A)

## Context
Since D15-A2 the mock card gateway declines a payment for one of five reasons — `card_declined`, `insufficient_funds`,
`authentication_failed` (3-D Secure not passed), `processing_error`, `timeout` — and reports it as `failureCode` on the
payment (`GET /gateway/payments/{id}`) and in the event. The buyer's screens (D16-A1) should say *why* a card payment
failed, and the admin's order panel should show it next to the attempt.

Until now a declined payment only became `payments.status = 'failed'`; the reason was lost. The gateway also appends
`&reason=` to the return URL, but that is an unsigned hint the buyer's browser carries once — gone as soon as the buyer
leaves the return page, never seen by the admin. The ERD is frozen since G1, so a new column needs this ADR.

## Decision
- **One nullable column `payments.failure_code`** (enum `payment_failure_code`, the five values above; migration
  `0011_payment_failure_code.sql`). The contract's copy of the list is `CARD_FAILURE_CODES` in
  `src/lib/schemas/payment.ts`; a unit test keeps the two equal.
- **Only a `failed` attempt has one:** `CHECK (failure_code IS NULL OR status = 'failed')`. `NULL` on a failed attempt
  means "no reason we know" (an attempt that failed before D16-B1, or a gateway that sent none).
- **Written by the worker only**, from the gateway's own answer, when it marks the attempt `failed`
  (`src/server/jobs/payment-event.ts`; column grant `UPDATE (failure_code)` to `horeca_worker`). The web login cannot
  write it — like `status` after `pending`, it is the gateway's word, not the buyer's.
- **The gateway client is lenient about it:** a missing, `null` or unknown value is read as `null`
  (`src/server/payments/gateway-client.ts`), because it is only a reason to show; the payment's `status` is what counts.
- **Read** through `getOrderPayments` (`OrderPaymentAttempt.failureCode`; matrix `payment.view`, unchanged). The texts
  the buyer sees come from the message catalogue (D16-A1); the codes never reach a user untranslated.

## Alternatives rejected (and why)
- **Only the URL hint (`&reason=`), no column** (option B). Less code and no migration, but the reason is visible only on
  the return page, once, and is unsigned; the order page and the admin would never know it.
- **Read it from `payment_events.raw`.** The worker already stores the gateway's answer there, but `payment_events` has
  no web access (worker only, by design), and finding "the latest event of each attempt" in a JSON column is a worse
  query than one column on the row the screens already read.
- **A free `text` column.** The five values are a closed contract with the gateway; an enum keeps a typo or a new
  gateway value out of the table (the client turns an unknown value into `NULL` first).
- **Store `step` too** (`three_d_secure` / `processing` while the payment is open). It is only true for a few seconds
  and changes without an event; the return URL's `status=processing` already tells the return page.

## Consequences
- Schema: migration 0011 (enum, column, CHECK, worker column grant). No new table, no RLS change: the existing read
  policies of `payments` cover the column.
- Code: `gateway-client.ts`, `payment-event.ts`, `domain/payments.ts`, `lib/schemas/payment.ts`, `db/schema/orders.ts`.
- Tests: the four new cards end to end against the real mock gateway (`tests/integration/place-order.test.ts`), the
  client's parsing (`gateway-client.test.ts`), the enum ↔ contract check (`domain/payments.test.ts`), the CHECK.
- Docs: `docs/specification/data-model.md`, `APPLIED.md` (D11-B2 … payments), README (gateway outcomes), the ERD
  `01-erd-complete` regenerated from the 0011 snapshot.
- For D16-A1 (Bogdan): show `failureCode` of the newest failed attempt; message keys per code.
