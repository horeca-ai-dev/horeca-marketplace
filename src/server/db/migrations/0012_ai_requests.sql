CREATE TYPE "public"."ai_failure_code" AS ENUM('MODEL_ERROR', 'INVALID_OUTPUT', 'TIMEOUT');--> statement-breakpoint
CREATE TYPE "public"."ai_request_kind" AS ENUM('attribute_suggestion');--> statement-breakpoint
CREATE TYPE "public"."ai_request_status" AS ENUM('pending', 'ready', 'failed');--> statement-breakpoint
CREATE TABLE "ai_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"supplier_org_id" text NOT NULL,
	"requested_by_user_id" text NOT NULL,
	"kind" "ai_request_kind" NOT NULL,
	"category_id" uuid,
	"input_text" text,
	"status" "ai_request_status" DEFAULT 'pending' NOT NULL,
	"failure_code" "ai_failure_code",
	"result" jsonb,
	"model" text,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cost_micro_usd" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "ai_requests_usage_not_negative" CHECK ("ai_requests"."input_tokens" >= 0 AND "ai_requests"."output_tokens" >= 0 AND "ai_requests"."cost_micro_usd" >= 0),
	CONSTRAINT "ai_requests_status_fields" CHECK (("ai_requests"."status" = 'ready') = ("ai_requests"."result" IS NOT NULL)
          AND ("ai_requests"."status" = 'failed') = ("ai_requests"."failure_code" IS NOT NULL)
          AND ("ai_requests"."status" = 'pending') = ("ai_requests"."finished_at" IS NULL)
          AND ("ai_requests"."status" = 'pending' OR "ai_requests"."input_text" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "ai_requests" ADD CONSTRAINT "ai_requests_supplier_org_id_organization_id_fk" FOREIGN KEY ("supplier_org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_requests" ADD CONSTRAINT "ai_requests_requested_by_user_id_user_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_requests" ADD CONSTRAINT "ai_requests_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_requests_supplier_created_idx" ON "ai_requests" USING btree ("supplier_org_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_requests_created_idx" ON "ai_requests" USING btree ("created_at");--> statement-breakpoint
-- ───────────── D17-B1 part 2 (stretch S3): grants, RLS and the day total of the AI usage table ─────────────
-- Web: reads its own rows; inserts a `pending` row with ONLY these columns (status, result, usage and cost keep their
-- defaults, so a supplier cannot write a result or a zero cost); never updates or deletes.
-- Worker: reads all rows; updates only what the finished request writes. Nobody deletes (the usage history stays).
GRANT SELECT ON "ai_requests" TO horeca_app;--> statement-breakpoint
GRANT INSERT ("supplier_org_id", "requested_by_user_id", "kind", "category_id", "input_text") ON "ai_requests" TO horeca_app;--> statement-breakpoint
GRANT SELECT ON "ai_requests" TO horeca_worker;--> statement-breakpoint
GRANT UPDATE ("status", "failure_code", "result", "model", "input_tokens", "output_tokens", "cost_micro_usd", "input_text", "finished_at") ON "ai_requests" TO horeca_worker;--> statement-breakpoint
ALTER TABLE ai_requests ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY ai_requests_read ON ai_requests FOR SELECT TO horeca_app USING (supplier_org_id = app.org_id() OR app.is_platform());--> statement-breakpoint
CREATE POLICY ai_requests_insert ON ai_requests FOR INSERT TO horeca_app
  WITH CHECK (supplier_org_id = app.org_id() AND app.own_supplier_can_edit() AND requested_by_user_id = app.user_id());--> statement-breakpoint
CREATE POLICY worker_read ON ai_requests FOR SELECT TO horeca_worker USING (true);--> statement-breakpoint
CREATE POLICY ai_requests_worker_update ON ai_requests FOR UPDATE TO horeca_worker USING (true) WITH CHECK (true);--> statement-breakpoint
-- The platform's AI spend today (calendar day in Podgorica), in micro-US-dollars, for the daily cost cap. A supplier
-- reads only its own rows, but the cap is for the whole platform: this returns the total and nothing else.
CREATE FUNCTION app.ai_cost_today_micro_usd() RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT coalesce(sum(cost_micro_usd), 0)::bigint FROM ai_requests
  WHERE created_at >= (date_trunc('day', now() AT TIME ZONE 'Europe/Podgorica') AT TIME ZONE 'Europe/Podgorica')
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app.ai_cost_today_micro_usd() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app.ai_cost_today_micro_usd() TO horeca_app, horeca_worker;
