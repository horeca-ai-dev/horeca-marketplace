/**
 * AI attribute suggestions (stretch S3, D17-B1; matrix: ai.suggestAttributes). The contract is
 * `src/lib/schemas/ai-suggestion.ts`.
 *
 * Not in `src/server/domain`: whether AI is on is configuration (`AI_ENABLED`, read through env.core), and the request
 * starts a Claude call. The functions keep the domain's shape `(tx, actor, input)` and its rules: `assertCan` first,
 * Zod again, typed errors.
 *
 * The flow (one `ai_requests` row per request, migration 0012):
 *   1. `requestAttributeSuggestion` — checks, then the limits (`assertAiLimits`), then inserts a `pending` row with the
 *      description (personal data already removed) and enqueues `ai.suggest` in the SAME transaction (rule 11).
 *   2. the worker (`src/server/jobs/ai-suggest.ts`) calls Claude outside any transaction and writes `ready` or
 *      `failed` into the row.
 *   3. `getAttributeSuggestion` — the form polls it (router.refresh) until the status is no longer `pending`. A row
 *      still `pending` after `AI_PENDING_STALE_SECONDS` is answered as `failed` / `TIMEOUT`, so the form falls back to
 *      filling in by hand even when the worker is down.
 * While AI is off (`AI_ENABLED=false`, the default and production) both refuse with 409 AI_DISABLED.
 */
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { env } from "@/env.core";
import {
  getAttributeSuggestionSchema,
  requestAttributeSuggestionSchema,
  type AttributeSuggestionRequest,
  type AttributeSuggestionView,
  type GetAttributeSuggestionInput,
  type RequestAttributeSuggestionInput,
} from "@/lib/schemas/ai-suggestion";
import { aiRequests } from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { Conflict, NotFound } from "@/server/domain/errors";
import { assertCan } from "@/server/domain/policy";
import {
  assertActiveLeafCategory,
  assertSupplierNotSuspended,
} from "@/server/domain/products";
import { parseInput } from "@/server/domain/validation";
import { enqueue } from "@/server/jobs/enqueue";
import { AI_SUGGEST_RETRY } from "@/server/jobs/queues";
import { scrubPersonalData } from "./prompt";
import { assertAiLimits } from "./usage";

/**
 * A request still `pending` this long after it was made is answered as failed (TIMEOUT). The worker needs at most
 * 2 × 20 s for the call (one SDK retry) plus the queue's pick-up time; two minutes leaves room for one job retry.
 */
export const AI_PENDING_STALE_SECONDS = 120;

/** The `result` column of a `ready` row, as the worker writes it (re-parsed: jsonb is not typed). */
const storedResultSchema = z.object({
  fields: z.array(
    z.object({
      key: z.string(),
      value: z.union([z.string(), z.number(), z.boolean()]),
    }),
  ),
  droppedCount: z.number().int().min(0),
});
export type StoredSuggestion = z.infer<typeof storedResultSchema>;

function assertAiEnabled() {
  if (!env.AI_ENABLED) {
    throw new Conflict("AI suggestions are switched off.", {
      reason: "AI_DISABLED",
    });
  }
}

/**
 * Asks for a suggestion for the description on the form. Checked: a supplier member, AI on, the supplier not
 * suspended, the category an active leaf (the same rules as saving the product), then the hourly limit and the daily
 * cap (409). Answers the id the form polls.
 */
export async function requestAttributeSuggestion(
  tx: Tx,
  actor: Actor,
  rawInput: RequestAttributeSuggestionInput,
): Promise<AttributeSuggestionRequest> {
  assertCan(actor, "ai.suggestAttributes");
  const input = parseInput(requestAttributeSuggestionSchema, rawInput);
  assertAiEnabled();
  await assertSupplierNotSuspended(tx, actor);
  await assertActiveLeafCategory(tx, input.categoryId);
  await assertAiLimits(tx, actor);

  // Plain SQL on purpose: the web login may insert only these five columns (column grants in migration 0012: never a
  // status, result or cost), and Drizzle's insert names EVERY column (with DEFAULT), which Postgres refuses.
  const inserted = await tx.execute<{ id: string }>(sql`
    insert into ai_requests (supplier_org_id, requested_by_user_id, kind, category_id, input_text)
    values (${actor.orgId}, ${actor.userId}, 'attribute_suggestion', ${input.categoryId},
            ${scrubPersonalData(input.description)})
    returning id`);
  const requestId = inserted.rows[0]!.id;
  await enqueue(tx, "ai.suggest", { requestId }, AI_SUGGEST_RETRY);
  return { requestId };
}

/** Reads one suggestion. Another supplier's request, or none with this id → NotFound. */
export async function getAttributeSuggestion(
  tx: Tx,
  actor: Actor,
  rawInput: GetAttributeSuggestionInput,
): Promise<AttributeSuggestionView> {
  assertCan(actor, "ai.suggestAttributes");
  const { requestId } = parseInput(getAttributeSuggestionSchema, rawInput);
  assertAiEnabled();

  const [row] = await tx
    .select({
      status: aiRequests.status,
      failureCode: aiRequests.failureCode,
      result: aiRequests.result,
      // Compared in the database, so the web server's clock does not matter.
      stale: sql<boolean>`${aiRequests.createdAt} < now() - make_interval(secs => ${AI_PENDING_STALE_SECONDS})`,
    })
    .from(aiRequests)
    .where(
      and(
        eq(aiRequests.id, requestId),
        eq(aiRequests.supplierOrgId, actor.orgId),
        eq(aiRequests.kind, "attribute_suggestion"),
      ),
    );
  if (!row) throw new NotFound();

  const none = { fields: [], droppedCount: 0 };
  if (row.status === "ready") {
    return {
      requestId,
      status: "ready",
      ...storedResultSchema.parse(row.result),
      failureCode: null,
    };
  }
  if (row.status === "failed") {
    return {
      requestId,
      status: "failed",
      ...none,
      failureCode: row.failureCode ?? "MODEL_ERROR",
    };
  }
  if (row.stale) {
    return { requestId, status: "failed", ...none, failureCode: "TIMEOUT" };
  }
  return { requestId, status: "pending", ...none, failureCode: null };
}
