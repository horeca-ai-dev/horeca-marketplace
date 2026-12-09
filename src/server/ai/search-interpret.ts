/**
 * The model's half of the natural-language search (stretch S4, D18-B1): the catalogue's vocabulary read from the
 * database, and one call that turns a query into filters. Called only by the `ai.search` job (worker login) — the
 * vocabulary holds only what every logged-in user may see anyway (active categories, approved suppliers' names), and
 * `searchProducts` checks the filters again as the buyer.
 */
import { sql } from "drizzle-orm";
import type { InterpretedFilters } from "@/lib/schemas/ai-search";
import type { Tx } from "@/server/db/tx";
import { callModel, type AiUsage, type MessagesApi } from "./client";
import {
  SEARCH_SYSTEM_PROMPT,
  checkInterpretation,
  searchOutputSchema,
  searchUserMessage,
  type SearchVocabulary,
  type VocabularyAttribute,
} from "./search-prompt";

/** More suppliers than this are left out of the prompt (the catalogue has a handful; keeps the prompt small). */
const MAX_SUPPLIERS = 50;

/**
 * Active categories whose every ancestor is active (the search refuses the others), with the filterable attributes
 * each defines itself, and the approved suppliers.
 */
export async function loadSearchVocabulary(tx: Tx): Promise<SearchVocabulary> {
  const categories = await tx.execute<{
    id: string;
    parent_id: string | null;
    name: string;
  }>(sql`
    select c.id, c.parent_id, c.name
    from categories c
    where not exists (select 1 from categories a where a.path @> c.path and not a.is_active)
    order by c.path`);
  const attributes = await tx.execute<{
    category_id: string;
    key: string;
    label: string;
    type: VocabularyAttribute["type"];
    unit: string | null;
    options: { value: string; label: string }[] | null;
    min_value: string | null;
    max_value: string | null;
  }>(sql`
    select category_id, key, label, type, unit, options, min_value, max_value
    from category_attributes
    where is_active and filterable and type in ('enum', 'boolean', 'number')
    order by position, key`);
  const suppliers = await tx.execute<{ id: string; name: string }>(sql`
    select organization_id as id, legal_name as name
    from org_profiles
    where type = 'supplier' and status = 'approved'
    order by legal_name
    limit ${MAX_SUPPLIERS}`);

  const rows = categories.rows;
  const nameOf = new Map(rows.map((r) => [r.id, r]));
  const pathName = (id: string): string => {
    const row = nameOf.get(id)!;
    return row.parent_id && nameOf.has(row.parent_id)
      ? `${pathName(row.parent_id)} > ${row.name}`
      : row.name;
  };
  const attributesOf = new Map<string, VocabularyAttribute[]>();
  for (const a of attributes.rows) {
    if (!nameOf.has(a.category_id)) continue;
    const list = attributesOf.get(a.category_id) ?? [];
    list.push({
      key: a.key,
      label: a.label,
      type: a.type,
      unit: a.unit,
      options: a.options,
      min: a.min_value === null ? null : Number(a.min_value),
      max: a.max_value === null ? null : Number(a.max_value),
    });
    attributesOf.set(a.category_id, list);
  }
  return {
    categories: rows.map((r, i) => ({
      handle: `c${i + 1}`,
      id: r.id,
      name: pathName(r.id),
      parentId: r.parent_id,
      attributes: attributesOf.get(r.id) ?? [],
    })),
    suppliers: suppliers.rows.map((s, i) => ({
      handle: `s${i + 1}`,
      id: s.id,
      name: s.name,
    })),
  };
}

export type InterpretationOutcome =
  | { ok: true; filters: InterpretedFilters; usage: AiUsage }
  | {
      ok: false;
      failureCode: "MODEL_ERROR" | "INVALID_OUTPUT" | "TIMEOUT";
      usage: AiUsage;
    };

/** One call: the query → filters the vocabulary knows; any problem → a failure code (the page keeps the plain search). */
export async function interpretQuery(
  vocabulary: SearchVocabulary,
  query: string,
  options: { api?: MessagesApi } = {},
): Promise<InterpretationOutcome> {
  const reply = await callModel(
    {
      system: SEARCH_SYSTEM_PROMPT,
      user: searchUserMessage(vocabulary, query),
      schema: searchOutputSchema(vocabulary),
    },
    options,
  );
  if (!reply.ok) return reply;
  const filters = checkInterpretation(vocabulary, reply.answer, query);
  if (!filters) {
    return { ok: false, failureCode: "INVALID_OUTPUT", usage: reply.usage };
  }
  return { ok: true, filters, usage: reply.usage };
}
