-- D18-B1 part 2a (stretch S4): ai_requests holds every organization's AI requests, not only suppliers' — the
-- natural-language search (kind search_interpretation) is for buyers, suppliers and the platform alike.
--
-- Hand-written (`drizzle-kit generate --custom`): a column rename needs drizzle-kit's interactive prompt, which a
-- non-interactive shell cannot answer. meta/0013_snapshot.json was brought in line with src/server/db/schema/ai.ts by
-- hand; `pnpm db:generate` reports "No schema changes" against it.
ALTER TYPE "public"."ai_request_kind" ADD VALUE 'search_interpretation';--> statement-breakpoint
ALTER TABLE "ai_requests" RENAME COLUMN "supplier_org_id" TO "org_id";--> statement-breakpoint
ALTER TABLE "ai_requests" RENAME CONSTRAINT "ai_requests_supplier_org_id_organization_id_fk" TO "ai_requests_org_id_organization_id_fk";--> statement-breakpoint
ALTER INDEX "ai_requests_supplier_created_idx" RENAME TO "ai_requests_org_created_idx";--> statement-breakpoint

-- The column grants (INSERT for horeca_app) and the read policy refer to the column itself, so they follow the rename.
-- The insert policy changes: an attribute suggestion still only for a supplier that is not suspended; a search
-- interpretation for any organization — always for the actor's own organization and user.
-- `kind` is compared as text: a new enum value cannot be used in the transaction that adds it, and the migrator runs
-- every pending migration in one transaction.
DROP POLICY ai_requests_insert ON ai_requests;--> statement-breakpoint
CREATE POLICY ai_requests_insert ON ai_requests FOR INSERT TO horeca_app
  WITH CHECK (org_id = app.org_id() AND requested_by_user_id = app.user_id() AND (
    (kind::text = 'attribute_suggestion' AND app.own_supplier_can_edit())
    OR kind::text = 'search_interpretation'));--> statement-breakpoint
