/**
 * The `ai.suggest` processor (stretch S3, D17-B1): one AI attribute suggestion. Enqueued by
 * `requestAttributeSuggestion` together with its `ai_requests` row. The checks and the bookkeeping (pending only, AI
 * on, daily cap, one writer, last attempt) are `runAiJob`'s (`ai-job.ts`); here: load the category's attribute
 * definitions, call the model, store the checked fields.
 */
import {
  NO_USAGE,
  suggestAttributes,
  type MessagesApi,
} from "@/server/ai/client";
import type { StoredSuggestion } from "@/server/ai/suggestions";
import { withSystemTx } from "@/server/db/tx";
import { loadAttributeDefinitions } from "@/server/domain/categories";
import { runAiJob, type AiJobResult } from "./ai-job";
import type { Payload } from "./queues";

export type AiSuggestOptions = {
  /** True on the last pg-boss attempt: a failure then marks the row `failed` before it is rethrown. */
  isLastAttempt?: boolean;
  /** Tests pass a fake messages API: CI never calls Claude. */
  api?: MessagesApi;
};

export async function processAiSuggest(
  data: Payload<"ai.suggest">,
  { isLastAttempt = false, api }: AiSuggestOptions = {},
): Promise<AiJobResult> {
  return runAiJob(
    data.requestId,
    "attribute_suggestion",
    { isLastAttempt },
    async ({ inputText, categoryId }) => {
      if (!categoryId) {
        return { ok: false, failureCode: "MODEL_ERROR", usage: NO_USAGE };
      }
      const definitions = await withSystemTx((tx) =>
        loadAttributeDefinitions(tx, categoryId),
      );
      const outcome = await suggestAttributes(definitions, inputText, { api });
      if (!outcome.ok) return outcome;
      const result: StoredSuggestion = {
        fields: outcome.fields,
        droppedCount: outcome.droppedCount,
      };
      return { ok: true, result, usage: outcome.usage };
    },
  );
}
