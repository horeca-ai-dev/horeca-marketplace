# 019 — Request for quote (stretch S5)

Date 11.12.2026 · Author @MarkoBojich with Claude · **Status: accepted** · S5-B1 (issue 355) · Decided by Marko (11.12)

## Context
Stretch goal S5 (`TASKS.md` → "Stretch"): a buyer asks several suppliers for a price for something it needs, compares
the answers and orders the one it likes. Not the same as a contract (decision 012 §3): a contract enables `direct`
mode for the whole catalogue; an RFQ is one purchase. The seams exist since decisions 9–11: `orders.source`
(`cart | rfq`) with `orders.rfq_quote_id` (CHECK: set exactly when the source is `rfq`), `order_lines.product_id`
nullable only for a line with `price_source = 'rfq'`, and `createOrder` (D9-B1), which knows nothing about the cart.
Three tables were drafted in `docs/decisions-9-11/schema/stretch.ts` and `rls.sql` (stretch section) but never
migrated. The ERD is frozen since G1, so new tables need this ADR. Marko and Bogdan decided on 11.12 (D19, the day of
the feature freeze) to build S5 after all; what is not merged by the freeze goes to README → Known limitations.

## Decision
1. **One RFQ = one item in free text**, not a catalogue product: title, optional description, quantity, unit (the
   product units), the last day for quotes (`quotes_due_on`, today … +60 days) and the buyer's delivery location. An
   RFQ is for what the catalogue does not have, or for a larger quantity than usual. Numbered `RFQ-<year>-<6 digits>`
   from a plain sequence (gaps allowed, like orders).
2. **The buyer names the suppliers when it sends the RFQ**: 1–5 approved suppliers, never its own company (same tax
   ID). Only they see the RFQ — enforced by the services (another organization's RFQ → 404) and by RLS through
   `rfq_invitations`. Any buyer member may send one (like the cart); the platform reads everything.
3. **A quote** is one invited supplier's answer for the RFQ's whole quantity: net unit price in cents, VAT rate (one
   of `settings.vat_rates_bps`), lead time in days, valid until (today … +90 days), an optional note. **One quote per
   supplier and RFQ, never edited or withdrawn.** A supplier quotes only while the RFQ is `open` and its last day has
   not passed, and not while it is suspended. A supplier never sees the other suppliers or their quotes.
4. **Statuses:** RFQ `open` → `closed` (the buyer closes it, or accepting a quote closes it). Quote `submitted` →
   `accepted` | `rejected` (accepting one rejects the others; closing the RFQ rejects all `submitted` ones).
   **`expired` is not stored**: a `submitted` quote past its `valid_until` is shown as `expired` and accepting it
   answers 409 — no job has to move a status at midnight, and nothing can be stale.
5. **Accepting a quote places an order** through `createOrder` with source `rfq` and `rfq_quote_id`: one sub-order of
   that supplier with one line — no product, `price_source = 'rfq'`, SKU = the RFQ number, name = the title, the
   quote's price and VAT rate, the RFQ's quantity and unit. The buyer chooses the mode as in the cart: `direct` only
   under an active contract with that supplier (createOrder already refuses it otherwise), else `platform`, and then
   the card payment starts after the commit, as after a checkout. Commission (on the net, the supplier's rate
   snapshotted), the ledger entries and the pro-forma are exactly those of any order. **No stock check**: the item is
   not in the supplier's stock API. The order's idempotency key is the quote (`rfq-quote:<id>`): accepting twice
   answers 409 `RFQ_QUOTE_NOT_OPEN`, never a second order.
6. **No e-mails for RFQs** in this version: the supplier sees new RFQs in its inbox, the buyer sees quotes on its RFQ.

Tables (migration 0015, part 2), from the draft with these changes: `rfq_requests` (+ `number`, `quotes_due_on`
instead of `deadline`; statuses `open | closed`), `rfq_invitations`, `rfq_quotes` (statuses `submitted | accepted |
rejected`); the FK `orders.rfq_quote_id → rfq_quotes(id)`. RLS as drafted: the buyer its own, an invited supplier the
RFQ and its own quote, the platform reads, the worker reads.

## Alternatives rejected (and why)
- **Several items per RFQ** (a list like a cart): more tables and screens (lines, a quote per line, partial
  acceptance), not doable before the freeze. One item covers the demo case; several → Known limitations.
- **An RFQ on a catalogue product**: the catalogue already has tiers and buyer prices (S1) for that; an RFQ is for
  what is not in it. A free-text line also needs no stock check.
- **Inviting suppliers later** (`rfq.invite` in the draft matrix) and **open RFQs any supplier may answer**: more
  states and a visibility rule that is harder to test; naming them once is enough for the demo.
- **Editing or withdrawing a quote** (`withdrawn` in the draft): a second write path and a race with accepting it.
  The supplier can say "valid until" instead.
- **`expired` as a stored status** (draft): needs a nightly job and can be stale between its runs; derived from the
  date it is always right.
- **The supplier sets the quantity** in its quote: then the buyer compares different things; the RFQ's quantity is
  fixed.
- **E-mails** (new RFQ → supplier, new quote → buyer): two templates and jobs; left out for time.

## Consequences
- Contract for Bogdan's S5-A1 / S5-A2: `src/lib/schemas/rfq.ts`; services `src/server/domain/rfq.ts` and
  `src/server/rfq/accept-quote.ts`; actions `src/server/actions/rfq.ts`. Part 1 = stubs with the final signatures.
- Policies `rfq.create`, `rfq.close`, `rfq.view`, `rfqQuote.submit`, `rfqQuote.accept` in `PERMISSIONS` and
  `permission-matrix.md` §2 → Orders & money (the draft rows `.invite` and `.withdraw` are gone).
- New 409 reasons: `RFQ_CLOSED`, `RFQ_QUOTES_DUE_PASSED`, `RFQ_QUOTE_ALREADY_SUBMITTED`, `RFQ_QUOTE_NOT_OPEN`,
  `RFQ_QUOTE_EXPIRED`.
- An RFQ order line has no product: the order screens already show lines from their snapshots only (rule 8).
- An RFQ sub-order is not sent to the supplier's order API (its line is no catalogue product, and the quote is the
  supplier's commitment): once ready (direct, or its card part paid), the `supplier.submit` job marks it `accepted`
  without calling the API (S5-B2).
- README → Known limitations (at the freeze): one item per RFQ, no edit / withdraw, no e-mails, no inviting later.
