/**
 * AI natural-language search (stretch S4, D18-B1) — the contract between the catalogue screen (D18-A1: the search box's
 * AI mode and the "Protumačeno iz Vaše pretrage" chips) and the server (`src/server/ai/search.ts`; matrix:
 * search.naturalLanguage).
 *
 * The flow (decided 09.12 with Marko, the same as S3's attribute suggestions):
 *   1. the buyer types a sentence ("nerđajuća kolica za posluživanje do 200 €") → `interpretSearchAction({ query })`
 *      answers `{ requestId }`; the page shows the PLAIN search for the query meanwhile (`q` = the query);
 *   2. the page polls `getSearchInterpretation({ requestId })` (Server Component + `router.refresh()`) while it is
 *      `pending`;
 *   3. `ready` → `filters` is the catalogue's OWN filter object: put it in the URL with `catalogueHref`, and
 *      `searchProducts` checks it again like any other URL; `failed` → stay on the plain search.
 * Every error of the action (AI off, a limit reached) also means: stay on the plain search. The conflict texts of
 * those reasons talk about attributes (S3), so the search does not show them.
 */
import { z } from "zod";
import type { AiFailureCode, AiSuggestionStatus } from "./ai-suggestion";
import type { SearchProductsInput } from "./search";

export const AI_SEARCH_QUERY_MIN = 3;
/** The catalogue's own `q` limit, so the query can always become the plain search. */
export const AI_SEARCH_QUERY_MAX = 100;

export const interpretSearchSchema = z.strictObject({
  /** What the buyer typed (untrusted text; never followed as instructions). */
  query: z
    .string()
    .trim()
    .min(AI_SEARCH_QUERY_MIN, "Write a few words to search for.")
    .max(AI_SEARCH_QUERY_MAX),
});
export type InterpretSearchInput = z.input<typeof interpretSearchSchema>;

/** What the action answers: the id the page polls. */
export type SearchInterpretationRequest = { requestId: string };

export const getSearchInterpretationSchema = z.strictObject({
  requestId: z.uuid(),
});
export type GetSearchInterpretationInput = z.input<
  typeof getSearchInterpretationSchema
>;

/**
 * The part of the catalogue's filter object an interpretation may fill in. Never sort or page: those stay the
 * page's. `q` is what the filters do not cover (may be left out).
 */
export type InterpretedFilters = Pick<
  SearchProductsInput,
  | "q"
  | "categoryId"
  | "minPriceCents"
  | "maxPriceCents"
  | "supplierIds"
  | "attributes"
>;

export type SearchInterpretationView = {
  requestId: string;
  status: AiSuggestionStatus;
  /** `ready` only (else null): the filters read from the query, ready for `catalogueHref`. */
  filters: InterpretedFilters | null;
  /** Only with `failed`: MODEL_ERROR, INVALID_OUTPUT or TIMEOUT — for the page all three mean "plain search". */
  failureCode: AiFailureCode | null;
};
