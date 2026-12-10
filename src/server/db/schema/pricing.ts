/**
 * Stretch S1 price tables (S1-B1, ADR 017; migration 0014): volume price tiers and buyer-specific prices. The price a
 * line gets is decided by `resolveUnitPrices` (src/server/domain/pricing.ts): buyer price valid today > the tier with
 * the highest `min_quantity` the line reaches > `products.base_price_cents`. All prices are net, in cents.
 *
 * Both tables name the product AND its supplier; a composite foreign key onto `products (id, supplier_org_id)` makes
 * the database guarantee the supplier is the product's own. Nothing is ever UPDATEd: tiers are replaced as a list
 * (delete + insert), a buyer price is corrected by delete + create.
 *
 * Not expressible in Drizzle — in the migration's hand-written part:
 *   - `buyer_prices_no_overlap`: EXCLUDE USING gist (product_id WITH =, buyer_org_id WITH =,
 *     daterange(valid_from, valid_to, '[]') WITH &&) — two periods of the same product and buyer never overlap
 *     (extension `btree_gist`);
 *   - the trigger `app.buyer_prices_buyer_guard`: `buyer_org_id` is a BUYER organization.
 *
 * Owner org type · RLS (policies in migration 0014):
 *   price_tiers   supplier · read: whoever sees the product (products' own policy); insert / delete: the supplier,
 *                 not suspended, its own rows; platform reads through the products policy; no update.
 *   buyer_prices  supplier · read: the supplier that set it, the named buyer ONLY while it is valid today
 *                 (Europe/Podgorica), the platform; insert: the supplier, not suspended, for a buyer with an ACTIVE
 *                 contract with it; delete: the supplier, not suspended; no update.
 *   Worker: reads both (the seed's demo orders price their lines through the resolver).
 */
import { sql } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  integer,
  pgTable,
  text,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { organization } from "./auth";
import { products } from "./catalogue";
import { cents, createdAt } from "./shared";

/** Same ceilings as `products.base_price_cents` (the contract) and `MAX_ORDER_QUANTITY`. */
const MAX_PRICE_CENTS = 100_000_000;
const MAX_QUANTITY = 100_000;

export const priceTiers = pgTable(
  "price_tiers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id").notNull(),
    supplierOrgId: text("supplier_org_id")
      .notNull()
      .references(() => organization.id),
    /** The tier applies from this quantity of one cart line upwards. */
    minQuantity: integer("min_quantity").notNull(),
    /** Net unit price in cents. */
    unitPriceCents: cents("unit_price_cents").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: "price_tiers_product_supplier_fk",
      columns: [t.productId, t.supplierOrgId],
      foreignColumns: [products.id, products.supplierOrgId],
    }),
    uniqueIndex("price_tiers_product_min_uq").on(t.productId, t.minQuantity),
    check(
      "price_tiers_values",
      sql`${t.minQuantity} BETWEEN 2 AND ${sql.raw(String(MAX_QUANTITY))} AND ${t.unitPriceCents} BETWEEN 1 AND ${sql.raw(String(MAX_PRICE_CENTS))}`,
    ),
  ],
);

export const buyerPrices = pgTable(
  "buyer_prices",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    productId: uuid("product_id").notNull(),
    supplierOrgId: text("supplier_org_id")
      .notNull()
      .references(() => organization.id),
    buyerOrgId: text("buyer_org_id")
      .notNull()
      .references(() => organization.id),
    /** Net unit price in cents. */
    unitPriceCents: cents("unit_price_cents").notNull(),
    /** First day it applies (Europe/Podgorica calendar), included. */
    validFrom: date("valid_from").notNull(),
    /** Last day it applies, included; NULL = open-ended. */
    validTo: date("valid_to"),
    createdAt: createdAt(),
  },
  (t) => [
    foreignKey({
      name: "buyer_prices_product_supplier_fk",
      columns: [t.productId, t.supplierOrgId],
      foreignColumns: [products.id, products.supplierOrgId],
    }),
    check(
      "buyer_prices_values",
      sql`${t.unitPriceCents} BETWEEN 1 AND ${sql.raw(String(MAX_PRICE_CENTS))} AND (${t.validTo} IS NULL OR ${t.validTo} >= ${t.validFrom})`,
    ),
    check(
      "buyer_prices_not_own_supplier",
      sql`${t.buyerOrgId} <> ${t.supplierOrgId}`,
    ),
  ],
);
