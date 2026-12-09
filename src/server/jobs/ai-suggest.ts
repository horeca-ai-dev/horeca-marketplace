/**
 * The `ai.suggest` processor (stretch S3, D17-B1): one AI attribute suggestion. Enqueued by
 * `requestAttributeSuggestion` together with its `ai_requests` row; acts for nobody (`withSystemTx`, worker login).
 *
 * The payload is untrusted (rule 11), so the row is re-read first and the model is called only when ALL of these hold:
 *   - the row exists, is an attribute suggestion and is still `pending` (a repeated job calls nothing);
 *   - AI is still on (`AI_ENABLED`) — switched off meanwhile → `failed` / MODEL_ERROR, nothing called;
 *   - the platform's daily cost cap is not reached (checked again here: the cap may have filled up since the request)
 *     → otherwise `failed` / MODEL_ERROR, nothing called.
 *
 * Steps (rule 11: no external call inside a transaction):
 *   1. read the row and the category's attribute definitions (short transaction)
 *   2. call Claude (`suggestAttributes`) — it never throws for an expected failure, it answers a failure code
 *   3. write the outcome into the row while it is still `pending`: status, result or failure code, the model, tokens,
 *      cost, and the description cleared (`input_text` NULL — descriptions are not kept)
 *
 * Only a database failure throws; pg-boss then retries once (AI_SUGGEST_RETRY). On the last attempt the row is marked
 * `failed` / MODEL_ERROR first, so the form does not wait for nothing (it would show TIMEOUT after 2 minutes anyway).
 * The model's output reaches the row only through `checkSuggestion` (the generated attribute schema); nothing it says
 * is executed or decides anything.
 */
import { and, eq } from "drizzle-orm";
import { env } from "@/env.core";
import type { AiFailureCode } from "@/lib/schemas/ai-suggestion";
import {
  suggestAttributes,
  type AiUsage,
  type MessagesApi,
  type SuggestionOutcome,
} from "@/server/ai/client";
import type { StoredSuggestion } from "@/server/ai/suggestions";
import { dailyCapReached } from "@/server/ai/usage";
import { aiRequests } from "@/server/db/schema";
import { withSystemTx } from "@/server/db/tx";
import type { AttributeDefinition } from "@/server/domain/attributes";
import { loadAttributeDefinitions } from "@/server/domain/categories";
import { getLogger } from "@/server/logger";
import type { Payload } from "./queues";

const log = getLogger("ai-suggest");

export type AiSuggestOptions = {
  /** True on the last pg-boss attempt: a failure then marks the row `failed` before it is rethrown. */
  isLastAttempt?: boolean;
  /** Tests pass a fake messages API: CI never calls Claude. */
  api?: MessagesApi;
};

/** What the job did — for tests and the log. */
export type AiSuggestResult =
  | "ready"
  | "failed"
  | "skipped" // gone, not pending, or another job finished it first
  | "not_called"; // AI off or the daily cap reached: failed without a call

const NO_USAGE: AiUsage = {
  model: null,
  inputTokens: 0,
  outputTokens: 0,
  costMicroUsd: 0,
};

type Work = { definitions: AttributeDefinition[]; description: string };

/** Step 1. `skip` = nothing to do; `refuse` = finish as failed without calling. */
async function prepare(
  requestId: string,
): Promise<Work | "skip" | { refuse: AiFailureCode }> {
  return withSystemTx(async (tx) => {
    const [row] = await tx
      .select({
        status: aiRequests.status,
        categoryId: aiRequests.categoryId,
        inputText: aiRequests.inputText,
      })
      .from(aiRequests)
      .where(
        and(
          eq(aiRequests.id, requestId),
          eq(aiRequests.kind, "attribute_suggestion"),
        ),
      );
    if (!row || row.status !== "pending") return "skip";
    if (!env.AI_ENABLED) {
      log.warn({ requestId }, "AI switched off: suggestion not called");
      return { refuse: "MODEL_ERROR" };
    }
    if (await dailyCapReached(tx)) {
      log.warn(
        { requestId },
        "AI daily cost cap reached: suggestion not called",
      );
      return { refuse: "MODEL_ERROR" };
    }
    if (!row.categoryId || !row.inputText) {
      log.error({ requestId }, "pending AI request without its input");
      return { refuse: "MODEL_ERROR" };
    }
    const definitions = await loadAttributeDefinitions(tx, row.categoryId);
    return { definitions, description: row.inputText };
  });
}

/** Step 3. Answers false when the row was no longer pending (another job finished it). */
async function finish(
  requestId: string,
  outcome: SuggestionOutcome,
): Promise<boolean> {
  const result: StoredSuggestion | null = outcome.ok
    ? { fields: outcome.fields, droppedCount: outcome.droppedCount }
    : null;
  const updated = await withSystemTx((tx) =>
    tx
      .update(aiRequests)
      .set({
        status: outcome.ok ? "ready" : "failed",
        result,
        failureCode: outcome.ok ? null : outcome.failureCode,
        model: outcome.usage.model,
        inputTokens: outcome.usage.inputTokens,
        outputTokens: outcome.usage.outputTokens,
        costMicroUsd: outcome.usage.costMicroUsd,
        inputText: null,
        finishedAt: new Date(),
      })
      .where(
        and(eq(aiRequests.id, requestId), eq(aiRequests.status, "pending")),
      )
      .returning({ id: aiRequests.id }),
  );
  return updated.length > 0;
}

export async function processAiSuggest(
  data: Payload<"ai.suggest">,
  { isLastAttempt = false, api }: AiSuggestOptions = {},
): Promise<AiSuggestResult> {
  const { requestId } = data;
  try {
    const work = await prepare(requestId);
    if (work === "skip") return "skipped";
    if ("refuse" in work) {
      await finish(requestId, {
        ok: false,
        failureCode: work.refuse,
        usage: NO_USAGE,
      });
      return "not_called";
    }
    const outcome = await suggestAttributes(
      work.definitions,
      work.description,
      { api },
    );
    if (!(await finish(requestId, outcome))) return "skipped";
    log.info(
      {
        requestId,
        status: outcome.ok ? "ready" : "failed",
        model: outcome.usage.model,
        costMicroUsd: outcome.usage.costMicroUsd,
      },
      "AI suggestion finished",
    );
    return outcome.ok ? "ready" : "failed";
  } catch (err) {
    if (isLastAttempt) {
      log.error({ err, requestId }, "AI suggestion job failed for good");
      await finish(requestId, {
        ok: false,
        failureCode: "MODEL_ERROR",
        usage: NO_USAGE,
      }).catch((finishErr: unknown) =>
        log.error({ err: finishErr, requestId }, "could not mark it failed"),
      );
    }
    throw err;
  }
}
