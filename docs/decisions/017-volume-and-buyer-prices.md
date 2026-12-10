# 017 — Volume price tiers and buyer-specific prices (stretch S1)

Date 10.12.2026 · Author @MarkoBojich with Claude · **Status: accepted** · S1-B1 (issue 337) · Decided by Marko (10.12)

## Context
Stretch goal S1 (`TASKS.md` → "Only if time"): a supplier gives lower prices for larger quantities and agrees special
prices with single buyers. The seams have existed since decisions 9–11: every price a buyer pays comes from one
function, `resolveUnitPrices` (`PricingResolver`, `src/server/domain/pricing.ts`; until now the base price for
everybody), and every order line has `price_source` (`base | tier | buyer | rfq`, always `base` so far). The tables were
drafted in `docs/decisions-9-11/schema/stretch.ts` and `rls.sql` (stretch section) but never migrated. The ERD is frozen
since G1, so two new tables need this ADR.

## Decision
- **Two tables (migration 0014, part 2)** as drafted:
  - `price_tiers` — per product: `min_quantity` (≥ 2, unique per product) → net `unit_price_cents` (> 0). At most
    **5 tiers per product**. **No validity window.**
  - `buyer_prices` — per (product, buyer): net `unit_price_cents` from `valid_from` to `valid_to` (dates, both days
    included, in Europe/Podgorica; `valid_to` NULL = open-ended). Two periods of the same product and buyer never
    overlap (an exclusion constraint, `btree_gist`); the buyer must be a buyer organization and the product the
    supplier's own (checked in the database too).
- **Precedence:** buyer price valid today > the tier with the highest `min_quantity` that the line's quantity reaches >
  base price. A tier is chosen by the quantity of **one cart line** (one product), not by the cart total. The buyer price
  wins even when a tier would be cheaper: it is what the two companies agreed.
- **The resolver gets the quantity:** `resolveUnitPrices(tx, actor, [{ id, basePriceCents, quantity }])`, called by
  the cart (both places), the checkout (through the cart view) and the seed's demo orders. Checkout copies the source
  onto `order_lines.price_source` (rule 8: the snapshot). With no tiers and no buyer prices everything is exactly as
  before.
- **The cart's "seen" price follows the quantity:** when the buyer adds or changes a quantity, the price for the NEW
  quantity becomes the seen one, so reaching a tier never shows "Cijena promijenjena". Only a change the buyer did not
  make (the supplier changed a price, a buyer price started or ended) does — and checkout answers `changed` as before.
- **Who manages:** every member of a supplier that is not suspended, for its own products that are not archived
  (`priceTier.manage`, `buyerPrice.manage` — the same people as `product.update`).
- **Which buyers:** only a buyer the supplier has an **active contract** with, checked when the price is created
  (409 `BUYER_PRICE_AGREEMENT_REQUIRED`, also for an unknown organization). Suppliers do not see the list of all
  buyers; they already see their contract parties (migration 0009). A price stays valid until its own `valid_to` if the
  contract ends later.
- **Who sees:** tiers — everybody who sees the product. A buyer price — the named buyer (only while it is valid), the
  supplier that set it, the platform (read only) (`price.viewBuyerSpecific`; RLS the second line, as drafted).
- **Editing:** tiers are saved as the whole list of a product at once (`setPriceTiers`); a buyer price is never edited —
  a correction is delete + create, so a stored row was always true as written.
- **Not changed:** the catalogue cards, the Meilisearch index, the price filter and sort keep the **base** price
  (decision 10.8: the index is the same for every buyer). README → Known limitations.

## Alternatives rejected (and why)
- **The lowest price wins** (instead of a fixed precedence). Easier to explain to a buyer, but it makes a negotiated
  price meaningless as soon as a tier undercuts it, and the spec (`TASKS.md` S1-B1) says buyer > tier > base.
- **Tiers by cart total or by the supplier group's total.** Needs the whole cart to price one line and changes one
  line's price when another line changes; per-line tiers are what HoReCa price lists use.
- **A validity window on tiers too.** Not asked for; a supplier changes its tiers by saving the list again.
- **Buyer prices for any buyer organization.** The supplier would need a list of every buyer company (a data leak:
  today it sees only its contract parties), and a price for a buyer it has never dealt with has no use.
- **Price lists / buyer groups** (one price list for many buyers). More tables and screens than S1 can carry before
  G4.
- **Per-tier create / update / delete.** Three actions and a tier id for a list of at most 5 rows; replacing the list
  is one action and keeps the "unique quantity" check in one place.
- **Showing the buyer's own price in the catalogue cards.** Needs per-buyer prices in Meilisearch or a second read per
  page; the product page, the cart and checkout show it.

## Consequences
- Schema: migration 0014 (two tables, `btree_gist`, grants, RLS, checks); RLS tests section 15; `APPLIED.md`.
- Code: `src/lib/schemas/pricing.ts` (contract), `src/server/domain/prices.ts` (services), `pricing.ts` (resolver),
  `cart.ts`, `checkout.ts`, `create-order.ts` (`price_source`), `product-detail.ts` (`priceTiers`, `yourPrice`),
  `src/server/actions/prices.ts`, policy + permission matrix (`priceTier.manage`, `buyerPrice.manage`,
  `price.viewBuyerSpecific`, moved out of the stretch section).
- Contract for S1-A1 (Bogdan): `ProductDetail.priceTiers` / `.yourPrice`, `AvailableCartLine.priceSource` /
  `.basePriceCents`, `CheckoutLine.priceSource`, the editor's `getProductPricing` + three actions.
- Tests (S1-B2): precedence and the window, visibility (buyer B never sees buyer A's price), cart total = order total
  (fast-check), checkout `changed` when a price changes, nothing changes without tiers or buyer prices.
- If S1 is not finished at G4 (D19-AB1), what is missing goes to README → Known limitations.
