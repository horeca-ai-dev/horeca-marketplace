CREATE TYPE "public"."payment_failure_code" AS ENUM('card_declined', 'insufficient_funds', 'authentication_failed', 'processing_error', 'timeout');--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "failure_code" "payment_failure_code";--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_failure_code_failed_only" CHECK ("payments"."failure_code" IS NULL OR "payments"."status" = 'failed');--> statement-breakpoint
-- D16-B1 (issue 274, ADR 015): the worker writes why the gateway declined a payment (payment-event.ts). Web keeps its
-- 0006 column grants (status, provider_ref, updated_at); every login that reads payments reads the new column.
GRANT UPDATE ("failure_code") ON "payments" TO horeca_worker;
