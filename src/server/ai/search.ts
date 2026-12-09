/**
 * AI natural-language search (stretch S4, D18-B1; matrix: search.naturalLanguage). The contract is
 * `src/lib/schemas/ai-search.ts`; the functions keep the domain's shape `(tx, actor, input)` like S3's
 * `suggestions.ts`.
 *
 * ── STUB (part 1 of D18-B1, the contract for D18-A1) ──
 * Nothing is stored and no model is called yet. Asking answers a fresh request id; reading ANY request id answers a
 * canned `ready` interpretation built from the catalogue as the actor sees it — the first active category with
 * an active filterable enum attribute, its first option, and a price up to 200 € — so the chips and the redirect can be
 * built against the real types and real data. Part 2 (migration 0013: `ai_requests` for every organization, the
 * job, the limits) replaces both bodies; the signatures stay. While AI is off (`AI_ENABLED=false`, the default and
 * production) both refuse with 409 AI_DISABLED, so the canned answer never reaches a real user.
 */
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import {
  getSearchInterpretationSchema,
  interpretSearchSchema,
  type GetSearchInterpretationInput,
  type InterpretedFilters,
  type InterpretSearchInput,
  type SearchInterpretationRequest,
  type SearchInterpretationView,
} from "@/lib/schemas/ai-search";
import type { Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { assertCan } from "@/server/domain/policy";
import { parseInput } from "@/server/domain/validation";
import { assertAiEnabled } from "./usage";

/** Asks for an interpretation of the query. Every organization type may (matrix: B*, S*, P). */
export async function interpretSearch(
  tx: Tx,
  actor: Actor,
  rawInput: InterpretSearchInput,
): Promise<SearchInterpretationRequest> {
  assertCan(actor, "search.naturalLanguage");
  parseInput(interpretSearchSchema, rawInput);
  assertAiEnabled();
  void tx; // STUB: part 2 checks the limits, inserts an `ai_requests` row and enqueues the job; its id is the request id.
  return { requestId: randomUUID() };
}

/** Reads one interpretation. Part 2: another organization's request, or none with this id → NotFound. */
export async function getSearchInterpretation(
  tx: Tx,
  actor: Actor,
  rawInput: GetSearchInterpretationInput,
): Promise<SearchInterpretationView> {
  assertCan(actor, "search.naturalLanguage");
  const { requestId } = parseInput(getSearchInterpretationSchema, rawInput);
  assertAiEnabled();
  return {
    requestId,
    status: "ready",
    filters: await cannedFilters(tx),
    failureCode: null,
  };
}

/**
 * STUB: a category (active, and every category above it active — the search refuses one under an inactive parent)
 * with an active filterable enum attribute of its own, its first option, and up to 200 € net. Without such a category:
 * the price only.
 */
async function cannedFilters(tx: Tx): Promise<InterpretedFilters> {
  const result = await tx.execute<{
    category_id: string;
    key: string;
    options: { value: string }[];
  }>(sql`
    select ca.category_id, ca.key, ca.options
    from category_attributes ca
    join categories c on c.id = ca.category_id
    where ca.is_active and ca.filterable and ca.type = 'enum'
      and jsonb_array_length(ca.options) > 0
      and not exists (select 1 from categories a where a.path @> c.path and not a.is_active)
    order by c.path, ca.position
    limit 1`);
  const row = result.rows[0];
  const maxPriceCents = 20_000;
  if (!row?.options[0]) return { maxPriceCents };
  return {
    categoryId: row.category_id,
    attributes: { [row.key]: [row.options[0].value] },
    maxPriceCents,
  };
}
