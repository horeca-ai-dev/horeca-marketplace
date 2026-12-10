-- The unique pair the composite foreign keys below refer to: it must exist before them (drizzle-kit put it last).
CREATE UNIQUE INDEX "products_id_supplier_uq" ON "products" USING btree ("id","supplier_org_id");--> statement-breakpoint
CREATE TABLE "buyer_prices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"supplier_org_id" text NOT NULL,
	"buyer_org_id" text NOT NULL,
	"unit_price_cents" bigint NOT NULL,
	"valid_from" date NOT NULL,
	"valid_to" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "buyer_prices_values" CHECK ("buyer_prices"."unit_price_cents" BETWEEN 1 AND 100000000 AND ("buyer_prices"."valid_to" IS NULL OR "buyer_prices"."valid_to" >= "buyer_prices"."valid_from")),
	CONSTRAINT "buyer_prices_not_own_supplier" CHECK ("buyer_prices"."buyer_org_id" <> "buyer_prices"."supplier_org_id")
);
--> statement-breakpoint
CREATE TABLE "price_tiers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"supplier_org_id" text NOT NULL,
	"min_quantity" integer NOT NULL,
	"unit_price_cents" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_tiers_values" CHECK ("price_tiers"."min_quantity" BETWEEN 2 AND 100000 AND "price_tiers"."unit_price_cents" BETWEEN 1 AND 100000000)
);
--> statement-breakpoint
ALTER TABLE "buyer_prices" ADD CONSTRAINT "buyer_prices_supplier_org_id_organization_id_fk" FOREIGN KEY ("supplier_org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buyer_prices" ADD CONSTRAINT "buyer_prices_buyer_org_id_organization_id_fk" FOREIGN KEY ("buyer_org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buyer_prices" ADD CONSTRAINT "buyer_prices_product_supplier_fk" FOREIGN KEY ("product_id","supplier_org_id") REFERENCES "public"."products"("id","supplier_org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_tiers" ADD CONSTRAINT "price_tiers_supplier_org_id_organization_id_fk" FOREIGN KEY ("supplier_org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_tiers" ADD CONSTRAINT "price_tiers_product_supplier_fk" FOREIGN KEY ("product_id","supplier_org_id") REFERENCES "public"."products"("id","supplier_org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "price_tiers_product_min_uq" ON "price_tiers" USING btree ("product_id","min_quantity");--> statement-breakpoint
-- ───────────── S1-B1 part 2 (stretch S1, ADR 017): no overlapping periods, buyer check, grants, RLS ─────────────
-- Two periods of the same product and buyer never overlap; daterange(…, NULL, '[]') is open-ended. btree_gist gives
-- gist the `=` on uuid / text (a trusted extension: the database owner may create it, like ltree in 0000).
CREATE EXTENSION IF NOT EXISTS btree_gist;--> statement-breakpoint
ALTER TABLE "buyer_prices" ADD CONSTRAINT "buyer_prices_no_overlap" EXCLUDE USING gist
  ("product_id" WITH =, "buyer_org_id" WITH =, daterange("valid_from", "valid_to", '[]') WITH &&);--> statement-breakpoint
-- `buyer_org_id` must be a BUYER organization. A CHECK cannot look at org_profiles, and the supplier may not see every
-- profile under RLS, so a SECURITY DEFINER trigger checks it for every login (the seed included).
CREATE FUNCTION app.buyer_prices_buyer_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM org_profiles WHERE organization_id = NEW.buyer_org_id AND type = 'buyer') THEN
    RAISE EXCEPTION 'buyer_prices: % is not a buyer organization', NEW.buyer_org_id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
CREATE TRIGGER buyer_prices_buyer_guard BEFORE INSERT OR UPDATE OF buyer_org_id ON buyer_prices
  FOR EACH ROW EXECUTE FUNCTION app.buyer_prices_buyer_guard();--> statement-breakpoint
-- Web: read, insert, delete — never update (tiers are replaced as a list, a buyer price is deleted and created again).
-- Worker: read only (the seed's demo orders price their lines through the resolver).
GRANT SELECT, INSERT, DELETE ON "price_tiers", "buyer_prices" TO horeca_app;--> statement-breakpoint
GRANT SELECT ON "price_tiers", "buyer_prices" TO horeca_worker;--> statement-breakpoint
ALTER TABLE price_tiers ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE buyer_prices ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- Tiers are visible exactly when the product is (products' own policy: active + approved supplier, own, platform).
CREATE POLICY price_tiers_read ON price_tiers FOR SELECT TO horeca_app
  USING (EXISTS (SELECT 1 FROM products p WHERE p.id = price_tiers.product_id));--> statement-breakpoint
-- The composite foreign key already ties the row to the product's own supplier.
CREATE POLICY price_tiers_insert ON price_tiers FOR INSERT TO horeca_app
  WITH CHECK (supplier_org_id = app.org_id() AND app.own_supplier_can_edit());--> statement-breakpoint
CREATE POLICY price_tiers_delete ON price_tiers FOR DELETE TO horeca_app
  USING (supplier_org_id = app.org_id() AND app.own_supplier_can_edit());--> statement-breakpoint
-- A buyer sees its own price only while it is valid today (Europe/Podgorica): an upcoming price stays the supplier's.
CREATE POLICY buyer_prices_read ON buyer_prices FOR SELECT TO horeca_app USING (
  supplier_org_id = app.org_id() OR app.is_platform()
  OR (buyer_org_id = app.org_id() AND app.is_buyer()
      AND valid_from <= (now() AT TIME ZONE 'Europe/Podgorica')::date
      AND (valid_to IS NULL OR valid_to >= (now() AT TIME ZONE 'Europe/Podgorica')::date)));--> statement-breakpoint
-- Only for a buyer with an ACTIVE contract with this supplier (ADR 017; the service checks it first).
CREATE POLICY buyer_prices_insert ON buyer_prices FOR INSERT TO horeca_app WITH CHECK (
  supplier_org_id = app.org_id() AND app.own_supplier_can_edit()
  AND EXISTS (SELECT 1 FROM supplier_agreements a
              WHERE a.supplier_org_id = app.org_id() AND a.buyer_org_id = buyer_prices.buyer_org_id
                AND a.status = 'active'));--> statement-breakpoint
CREATE POLICY buyer_prices_delete ON buyer_prices FOR DELETE TO horeca_app
  USING (supplier_org_id = app.org_id() AND app.own_supplier_can_edit());--> statement-breakpoint
CREATE POLICY worker_read ON price_tiers FOR SELECT TO horeca_worker USING (true);--> statement-breakpoint
CREATE POLICY worker_read ON buyer_prices FOR SELECT TO horeca_worker USING (true);
