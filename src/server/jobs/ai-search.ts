/**
 * The `ai.search` processor (stretch S4, D18-B1): one natural-language search interpretation. Enqueued by
 * `interpretSearch` together with its `ai_requests` row. The checks and the bookkeeping (pending only, AI on, daily
 * cap, one writer, last attempt) are `runAiJob`'s (`ai-job.ts`); here: read the catalogue's vocabulary, call the
 * model, store the checked filters (`{ filters }`, re-checked by `getSearchInterpretation` and again by
 * `searchProducts` as the buyer).
 */
import type { MessagesApi } from "@/server/ai/client";
import type { StoredInterpretation } from "@/server/ai/search";
import {
  interpretQuery,
  loadSearchVocabulary,
} from "@/server/ai/search-interpret";
import { withSystemTx } from "@/server/db/tx";
import { runAiJob, type AiJobResult } from "./ai-job";
import type { Payload } from "./queues";

export type AiSearchOptions = {
  /** True on the last pg-boss attempt: a failure then marks the row `failed` before it is rethrown. */
  isLastAttempt?: boolean;
  /** Tests pass a fake messages API: CI never calls Claude. */
  api?: MessagesApi;
};

export async function processAiSearch(
  data: Payload<"ai.search">,
  { isLastAttempt = false, api }: AiSearchOptions = {},
): Promise<AiJobResult> {
  return runAiJob(
    data.requestId,
    "search_interpretation",
    { isLastAttempt },
    async ({ inputText }) => {
      const vocabulary = await withSystemTx((tx) => loadSearchVocabulary(tx));
      const outcome = await interpretQuery(vocabulary, inputText, { api });
      if (!outcome.ok) return outcome;
      const result: StoredInterpretation = { filters: outcome.filters };
      return { ok: true, result, usage: outcome.usage };
    },
  );
}
