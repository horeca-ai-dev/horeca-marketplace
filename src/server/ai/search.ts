/**
 * AI natural-language search (stretch S4, D18-B1; matrix: search.naturalLanguage). The contract is
 * `src/lib/schemas/ai-search.ts`; the functions keep the domain's shape `(tx, actor, input)` like S3's
 * `suggestions.ts`, and follow the same flow (one `ai_requests` row per request, migration 0013):
 *   1. `interpretSearch` — checks, then the limits (`assertAiLimits`: 60 an hour per organization, the shared daily
 *      cap), then inserts a `pending` row with the query (personal data already removed) and enqueues `ai.search` in
 *      the SAME transaction (rule 11). The page shows the plain search meanwhile.
 *   2. the worker (`src/server/jobs/ai-search.ts`) calls Claude outside any transaction and writes `ready` (the
 *      checked filters) or `failed` into the row.
 *   3. `getSearchInterpretation` — the page polls it while `pending`. A row still `pending` after
 *      `AI_PENDING_STALE_SECONDS` is answered as `failed` / `TIMEOUT`. Stored filters are checked once more against
 *      the catalogue's own filter schema; anything that does not pass → `failed` / INVALID_OUTPUT.
 * While AI is off (`AI_ENABLED=false`, the default and production) both refuse with 409 AI_DISABLED. The filters are
 * never trusted further than any URL: `searchProducts` checks them again as the buyer.
 */
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  getSearchInterpretationSchema,
  interpretSearchSchema,
  type GetSearchInterpretationInput,
  type InterpretedFilters,
  type InterpretSearchInput,
  type SearchInterpretationRequest,
  type SearchInterpretationView,
} from "@/lib/schemas/ai-search";
import { searchProductsSchema } from "@/lib/schemas/search";
import { aiRequests } from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { NotFound } from "@/server/domain/errors";
import { assertCan } from "@/server/domain/policy";
import { parseInput } from "@/server/domain/validation";
import { enqueue } from "@/server/jobs/enqueue";
import { AI_JOB_RETRY } from "@/server/jobs/queues";
import { scrubPersonalData } from "./prompt";
import { AI_PENDING_STALE_SECONDS } from "./suggestions";
import { assertAiEnabled, assertAiLimits } from "./usage";

/** The `result` column of a `ready` search row, as the worker writes it. */
export type StoredInterpretation = { filters: InterpretedFilters };

const storedResultSchema = z.object({ filters: z.unknown() });

/**
 * Asks for an interpretation of the query. Every organization type may (matrix: B*, S*, P). Checked: AI on, then
 * the hourly limit and the daily cap (409). Answers the id the page polls.
 */
export async function interpretSearch(
  tx: Tx,
  actor: Actor,
  rawInput: InterpretSearchInput,
): Promise<SearchInterpretationRequest> {
  assertCan(actor, "search.naturalLanguage");
  const { query } = parseInput(interpretSearchSchema, rawInput);
  assertAiEnabled();
  await assertAiLimits(tx, actor, "search_interpretation");

  // Plain SQL on purpose (as in suggestions.ts): the web login may insert only these columns (migration 0012).
  const inserted = await tx.execute<{ id: string }>(sql`
    insert into ai_requests (org_id, requested_by_user_id, kind, input_text)
    values (${actor.orgId}, ${actor.userId}, 'search_interpretation', ${scrubPersonalData(query)})
    returning id`);
  const requestId = inserted.rows[0]!.id;
  await enqueue(tx, "ai.search", { requestId }, AI_JOB_RETRY);
  return { requestId };
}

/** Reads one interpretation. Another organization's request, or none with this id → NotFound. */
export async function getSearchInterpretation(
  tx: Tx,
  actor: Actor,
  rawInput: GetSearchInterpretationInput,
): Promise<SearchInterpretationView> {
  assertCan(actor, "search.naturalLanguage");
  const { requestId } = parseInput(getSearchInterpretationSchema, rawInput);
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
        eq(aiRequests.orgId, actor.orgId),
        eq(aiRequests.kind, "search_interpretation"),
      ),
    );
  if (!row) throw new NotFound();

  if (row.status === "ready") {
    const filters = storedFilters(row.result);
    if (filters) {
      return { requestId, status: "ready", filters, failureCode: null };
    }
    return failed(requestId, "INVALID_OUTPUT");
  }
  if (row.status === "failed") {
    return failed(requestId, row.failureCode ?? "MODEL_ERROR");
  }
  if (row.stale) return failed(requestId, "TIMEOUT");
  return { requestId, status: "pending", filters: null, failureCode: null };
}

function failed(
  requestId: string,
  failureCode: NonNullable<SearchInterpretationView["failureCode"]>,
): SearchInterpretationView {
  return { requestId, status: "failed", filters: null, failureCode };
}

/** The stored filters, only if the catalogue's own schema accepts them; only the interpretation's fields. */
function storedFilters(result: unknown): InterpretedFilters | null {
  const stored = storedResultSchema.safeParse(result);
  if (!stored.success) return null;
  const parsed = searchProductsSchema.safeParse(stored.data.filters);
  if (!parsed.success) return null;
  const {
    q,
    categoryId,
    minPriceCents,
    maxPriceCents,
    supplierIds,
    attributes,
  } = parsed.data;
  const filters: InterpretedFilters = {};
  if (q !== undefined) filters.q = q;
  if (categoryId !== undefined) filters.categoryId = categoryId;
  if (minPriceCents !== undefined) filters.minPriceCents = minPriceCents;
  if (maxPriceCents !== undefined) filters.maxPriceCents = maxPriceCents;
  if (supplierIds !== undefined) filters.supplierIds = supplierIds;
  if (attributes !== undefined) filters.attributes = attributes;
  return filters;
}
