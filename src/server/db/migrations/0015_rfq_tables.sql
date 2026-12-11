CREATE TYPE "public"."rfq_quote_status" AS ENUM('submitted', 'accepted', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."rfq_status" AS ENUM('open', 'closed');--> statement-breakpoint
CREATE SEQUENCE "public"."rfq_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1;--> statement-breakpoint
CREATE TABLE "rfq_invitations" (
	"rfq_id" uuid NOT NULL,
	"supplier_org_id" text NOT NULL,
	"buyer_org_id" text NOT NULL,
	"supplier_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rfq_invitations_rfq_id_supplier_org_id_pk" PRIMARY KEY("rfq_id","supplier_org_id"),
	CONSTRAINT "rfq_invitations_not_own" CHECK ("rfq_invitations"."supplier_org_id" <> "rfq_invitations"."buyer_org_id")
);
--> statement-breakpoint
CREATE TABLE "rfq_quotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"rfq_id" uuid NOT NULL,
	"supplier_org_id" text NOT NULL,
	"buyer_org_id" text NOT NULL,
	"unit_price_cents" bigint NOT NULL,
	"vat_rate_bps" integer NOT NULL,
	"lead_time_days" integer NOT NULL,
	"valid_until" date NOT NULL,
	"note" text,
	"status" "rfq_quote_status" DEFAULT 'submitted' NOT NULL,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rfq_quotes_values" CHECK ("rfq_quotes"."unit_price_cents" BETWEEN 1 AND 100000000 AND "rfq_quotes"."vat_rate_bps" BETWEEN 0 AND 10000 AND "rfq_quotes"."lead_time_days" BETWEEN 0 AND 365),
	CONSTRAINT "rfq_quotes_decided" CHECK (("rfq_quotes"."status" = 'submitted') = ("rfq_quotes"."decided_at" IS NULL))
);
--> statement-breakpoint
CREATE TABLE "rfq_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"number" text NOT NULL,
	"buyer_org_id" text NOT NULL,
	"created_by_user_id" text NOT NULL,
	"buyer_name" text NOT NULL,
	"delivery_location_id" uuid NOT NULL,
	"delivery_city" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"quantity" integer NOT NULL,
	"unit" "product_unit" NOT NULL,
	"quotes_due_on" date NOT NULL,
	"status" "rfq_status" DEFAULT 'open' NOT NULL,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rfq_requests_number_unique" UNIQUE("number"),
	CONSTRAINT "rfq_requests_values" CHECK ("rfq_requests"."quantity" BETWEEN 1 AND 100000 AND length("rfq_requests"."title") BETWEEN 1 AND 120),
	CONSTRAINT "rfq_requests_closed" CHECK (("rfq_requests"."status" = 'closed') = ("rfq_requests"."closed_at" IS NOT NULL))
);
--> statement-breakpoint
-- The pair the composite foreign keys below refer to: it must exist before them (drizzle-kit put it last).
CREATE UNIQUE INDEX "rfq_requests_id_buyer_uq" ON "rfq_requests" USING btree ("id","buyer_org_id");--> statement-breakpoint
ALTER TABLE "rfq_invitations" ADD CONSTRAINT "rfq_invitations_supplier_org_id_organization_id_fk" FOREIGN KEY ("supplier_org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfq_invitations" ADD CONSTRAINT "rfq_invitations_request_buyer_fk" FOREIGN KEY ("rfq_id","buyer_org_id") REFERENCES "public"."rfq_requests"("id","buyer_org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfq_quotes" ADD CONSTRAINT "rfq_quotes_invitation_fk" FOREIGN KEY ("rfq_id","supplier_org_id") REFERENCES "public"."rfq_invitations"("rfq_id","supplier_org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfq_quotes" ADD CONSTRAINT "rfq_quotes_request_buyer_fk" FOREIGN KEY ("rfq_id","buyer_org_id") REFERENCES "public"."rfq_requests"("id","buyer_org_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfq_requests" ADD CONSTRAINT "rfq_requests_buyer_org_id_organization_id_fk" FOREIGN KEY ("buyer_org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfq_requests" ADD CONSTRAINT "rfq_requests_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rfq_requests" ADD CONSTRAINT "rfq_requests_delivery_location_id_buyer_locations_id_fk" FOREIGN KEY ("delivery_location_id") REFERENCES "public"."buyer_locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "rfq_quotes_rfq_supplier_uq" ON "rfq_quotes" USING btree ("rfq_id","supplier_org_id");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_rfq_quote_id_rfq_quotes_id_fk" FOREIGN KEY ("rfq_quote_id") REFERENCES "public"."rfq_quotes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "orders_rfq_quote_uq" ON "orders" USING btree ("rfq_quote_id") WHERE "orders"."rfq_quote_id" IS NOT NULL;--> statement-breakpoint
-- ───────────── S5-B1 part 2 (stretch S5, ADR 019): grants and RLS ─────────────
-- Web: the buyer writes requests and invitations and decides quotes (status columns only); a supplier writes its quote
-- once (no update grant is needed for it: the buyer is the only one who updates a quote). Worker: read only.
GRANT SELECT, INSERT ON "rfq_requests", "rfq_invitations", "rfq_quotes" TO horeca_app;--> statement-breakpoint
GRANT UPDATE ("status", "closed_at") ON "rfq_requests" TO horeca_app;--> statement-breakpoint
GRANT UPDATE ("status", "decided_at") ON "rfq_quotes" TO horeca_app;--> statement-breakpoint
GRANT USAGE ON SEQUENCE "rfq_number_seq" TO horeca_app;--> statement-breakpoint
GRANT SELECT ON "rfq_requests", "rfq_invitations", "rfq_quotes" TO horeca_worker;--> statement-breakpoint
ALTER TABLE rfq_requests ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE rfq_invitations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE rfq_quotes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- Invitations are read without looking at requests, so the requests policy may look at invitations (no recursion).
CREATE POLICY rfq_invitations_read ON rfq_invitations FOR SELECT TO horeca_app USING (
  (buyer_org_id = app.org_id() AND app.is_buyer()) OR (supplier_org_id = app.org_id() AND app.is_supplier())
  OR app.is_platform());--> statement-breakpoint
-- Only INVITED suppliers see a request.
CREATE POLICY rfq_requests_read ON rfq_requests FOR SELECT TO horeca_app USING (
  (buyer_org_id = app.org_id() AND app.is_buyer()) OR app.is_platform()
  OR (app.is_supplier() AND EXISTS (SELECT 1 FROM rfq_invitations i
                                    WHERE i.rfq_id = rfq_requests.id AND i.supplier_org_id = app.org_id())));--> statement-breakpoint
-- A new request is the buyer's own, open, sent by the user acting, for one of its own locations that is not archived.
CREATE POLICY rfq_requests_insert ON rfq_requests FOR INSERT TO horeca_app WITH CHECK (
  buyer_org_id = app.org_id() AND app.is_buyer() AND created_by_user_id = app.user_id()
  AND status = 'open' AND closed_at IS NULL
  AND EXISTS (SELECT 1 FROM buyer_locations l WHERE l.id = rfq_requests.delivery_location_id
              AND l.organization_id = app.org_id() AND l.archived_at IS NULL));--> statement-breakpoint
CREATE POLICY rfq_requests_update ON rfq_requests FOR UPDATE TO horeca_app
  USING (buyer_org_id = app.org_id() AND app.is_buyer())
  WITH CHECK (buyer_org_id = app.org_id() AND app.is_buyer());--> statement-breakpoint
-- The buyer invites into its own OPEN request, and only an approved supplier (a buyer reads approved suppliers).
CREATE POLICY rfq_invitations_insert ON rfq_invitations FOR INSERT TO horeca_app WITH CHECK (
  buyer_org_id = app.org_id() AND app.is_buyer()
  AND EXISTS (SELECT 1 FROM rfq_requests r WHERE r.id = rfq_invitations.rfq_id
              AND r.buyer_org_id = app.org_id() AND r.status = 'open')
  AND EXISTS (SELECT 1 FROM org_profiles p WHERE p.organization_id = rfq_invitations.supplier_org_id
              AND p.type = 'supplier' AND p.status = 'approved'));--> statement-breakpoint
-- A supplier sees only its own quote; the buyer every quote of its requests.
CREATE POLICY rfq_quotes_read ON rfq_quotes FOR SELECT TO horeca_app USING (
  (supplier_org_id = app.org_id() AND app.is_supplier()) OR (buyer_org_id = app.org_id() AND app.is_buyer())
  OR app.is_platform());--> statement-breakpoint
-- A quote: the supplier's own, not suspended, `submitted`, while the request is open and its last day has not passed.
-- The invitation itself is guaranteed by the composite foreign key rfq_quotes_invitation_fk.
CREATE POLICY rfq_quotes_insert ON rfq_quotes FOR INSERT TO horeca_app WITH CHECK (
  supplier_org_id = app.org_id() AND app.own_supplier_can_edit()
  AND status = 'submitted' AND decided_at IS NULL
  AND EXISTS (SELECT 1 FROM rfq_requests r WHERE r.id = rfq_quotes.rfq_id AND r.status = 'open'
              AND r.quotes_due_on >= (now() AT TIME ZONE 'Europe/Podgorica')::date));--> statement-breakpoint
-- Only the buyer decides a quote (accept / reject); a supplier never changes its quote.
CREATE POLICY rfq_quotes_update ON rfq_quotes FOR UPDATE TO horeca_app
  USING (buyer_org_id = app.org_id() AND app.is_buyer())
  WITH CHECK (buyer_org_id = app.org_id() AND app.is_buyer());--> statement-breakpoint
CREATE POLICY worker_read ON rfq_requests FOR SELECT TO horeca_worker USING (true);--> statement-breakpoint
CREATE POLICY worker_read ON rfq_invitations FOR SELECT TO horeca_worker USING (true);--> statement-breakpoint
CREATE POLICY worker_read ON rfq_quotes FOR SELECT TO horeca_worker USING (true);--> statement-breakpoint
-- An order from a quote (source rfq): the quote is the buyer's own and already ACCEPTED (accept first, then order).
DROP POLICY orders_insert ON orders;--> statement-breakpoint
CREATE POLICY orders_insert ON orders FOR INSERT TO horeca_app
  WITH CHECK (buyer_org_id = app.org_id() AND app.is_buyer() AND placed_by_user_id = app.user_id()
              AND status = 'in_progress' AND payment_status = 'unpaid'
              AND (rfq_quote_id IS NULL OR EXISTS (SELECT 1 FROM rfq_quotes q WHERE q.id = orders.rfq_quote_id
                                                   AND q.buyer_org_id = app.org_id() AND q.status = 'accepted')));
