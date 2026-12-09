/**
 * AI attribute suggestions (stretch S3, D17-B1; matrix: ai.suggestAttributes). The contract is
 * `src/lib/schemas/ai-suggestion.ts`.
 *
 * Not in `src/server/domain`: whether AI is on is configuration (`AI_ENABLED`, read through env.core), and the next
 * parts add the Claude client. The functions keep the domain's shape `(tx, actor, input)` and its rules: `assertCan`
 * first, Zod again, typed errors.
 *
 * ── STUB (part 1 of D17-B1, the contract for D17-A1) ──
 * Nothing is stored and no model is called yet. The request id IS the category id, and reading it answers a canned
 * suggestion built from the category's attribute definitions, so the UI can be built against the real types. Parts 2
 * (usage table `ai_requests`, client, limits) and 3 (the job) replace both function bodies; the signatures stay.
 * While AI is off (`AI_ENABLED=false`, the default and production) both refuse with 409 AI_DISABLED, so the canned
 * answer never reaches a real user.
 */
import { env } from "@/env.core";
import {
  getAttributeSuggestionSchema,
  requestAttributeSuggestionSchema,
  type AttributeSuggestionRequest,
  type AttributeSuggestionView,
  type GetAttributeSuggestionInput,
  type RequestAttributeSuggestionInput,
  type SuggestedAttribute,
} from "@/lib/schemas/ai-suggestion";
import type { Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import {
  attributeValuesSchema,
  type AttributeDefinition,
} from "@/server/domain/attributes";
import {
  loadAttributeDefinitions,
  loadCategoryChain,
} from "@/server/domain/categories";
import { Conflict, NotFound } from "@/server/domain/errors";
import { assertCan } from "@/server/domain/policy";
import {
  assertActiveLeafCategory,
  assertSupplierNotSuspended,
} from "@/server/domain/products";
import { parseInput } from "@/server/domain/validation";

function assertAiEnabled() {
  if (!env.AI_ENABLED) {
    throw new Conflict("AI suggestions are switched off.", {
      reason: "AI_DISABLED",
    });
  }
}

/**
 * Asks for a suggestion for the description on the form. Checked: a supplier member, AI on, the supplier not
 * suspended, the category an active leaf (the same rules as saving the product).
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
  // STUB: parts 2–3 insert an `ai_requests` row and enqueue the job; its id is the request id.
  return { requestId: input.categoryId };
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
  // STUB: the request id is the category id (see the header).
  if ((await loadCategoryChain(tx, requestId)).length === 0) {
    throw new NotFound();
  }
  const definitions = await loadAttributeDefinitions(tx, requestId);
  return {
    requestId,
    status: "ready",
    fields: cannedFields(definitions),
    droppedCount: 0,
    failureCode: null,
  };
}

/** STUB: one plausible value per active attribute (text attributes left out), checked by the generated schema. */
function cannedFields(
  definitions: AttributeDefinition[],
): SuggestedAttribute[] {
  const fields: SuggestedAttribute[] = [];
  for (const def of definitions) {
    if (!def.isActive) continue;
    if (def.type === "enum" && def.options?.[0]) {
      fields.push({ key: def.key, value: def.options[0].value });
    } else if (def.type === "number") {
      fields.push({ key: def.key, value: Number(def.minValue ?? 1) });
    } else if (def.type === "boolean") {
      fields.push({ key: def.key, value: true });
    }
  }
  const schema = attributeValuesSchema(definitions, { complete: false });
  return fields.filter(
    (field) => schema.safeParse({ [field.key]: field.value }).success,
  );
}
