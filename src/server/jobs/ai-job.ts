/**
 * What the two AI jobs share (stretch S3 `ai.suggest`, S4 `ai.search`): one `ai_requests` row, worked on by the worker
 * login (`withSystemTx`). The payload is untrusted (rule 11), so the row is re-read first and the model is called only
 * when ALL of these hold:
 *   - the row exists, is of the job's kind and is still `pending` (a repeated job calls nothing);
 *   - AI is still on (`AI_ENABLED`) — switched off meanwhile → `failed` / MODEL_ERROR, nothing called;
 *   - the platform's daily cost cap is not reached (checked again here: it may have filled up since the request)
 *     → otherwise `failed` / MODEL_ERROR, nothing called. No new failure code, so the contracts stay as they are.
 *
 * Steps (rule 11: no external call inside a transaction):
 *   1. read the row (short transaction)
 *   2. the feature's `work`: load what it needs, call the model — it never throws for an expected failure
 *   3. write the outcome into the row while it is still `pending` (two jobs cannot overwrite each other): status,
 *      result or failure code, the model, tokens, cost, and the input cleared (`input_text` NULL — not kept)
 *
 * Only a database failure throws; pg-boss retries once (AI_JOB_RETRY). On the last attempt the row is marked
 * `failed` / MODEL_ERROR first, so the screen does not wait for nothing (it would answer TIMEOUT after 2 minutes
 * anyway). The model's output reaches the row only through the feature's own check; nothing it says is executed.
 */
import { and, eq } from "drizzle-orm";
import { env } from "@/env.core";
import type { AiFailureCode } from "@/lib/schemas/ai-suggestion";
import { NO_USAGE, type AiUsage } from "@/server/ai/client";
import { dailyCapReached, type AiRequestKind } from "@/server/ai/usage";
import { aiRequests } from "@/server/db/schema";
import { withSystemTx } from "@/server/db/tx";
import { getLogger } from "@/server/logger";

const log = getLogger("ai-job");

/** What a job did — for tests and the log. */
export type AiJobResult =
  | "ready"
  | "failed"
  | "skipped" // gone, not pending, or another job finished it first
  | "not_called"; // AI off, the daily cap reached, or no input: failed without a call

/** The row's input, for the feature's work. */
export type AiJobInput = { inputText: string; categoryId: string | null };

/** What the feature's work answers: the result to store (`ready`), or a failure code. */
export type AiJobOutcome =
  | { ok: true; result: unknown; usage: AiUsage }
  | { ok: false; failureCode: AiFailureCode; usage: AiUsage };

/** Step 1. `skip` = nothing to do; `refuse` = finish as failed without calling. */
async function prepare(
  requestId: string,
  kind: AiRequestKind,
): Promise<AiJobInput | "skip" | "refuse"> {
  return withSystemTx(async (tx) => {
    const [row] = await tx
      .select({
        status: aiRequests.status,
        categoryId: aiRequests.categoryId,
        inputText: aiRequests.inputText,
      })
      .from(aiRequests)
      .where(and(eq(aiRequests.id, requestId), eq(aiRequests.kind, kind)));
    if (!row || row.status !== "pending") return "skip";
    if (!env.AI_ENABLED) {
      log.warn({ requestId, kind }, "AI switched off: not called");
      return "refuse";
    }
    if (await dailyCapReached(tx)) {
      log.warn({ requestId, kind }, "AI daily cost cap reached: not called");
      return "refuse";
    }
    if (!row.inputText) {
      log.error({ requestId, kind }, "pending AI request without its input");
      return "refuse";
    }
    return { inputText: row.inputText, categoryId: row.categoryId };
  });
}

/** Step 3. Answers false when the row was no longer pending (another job finished it). */
async function finish(
  requestId: string,
  outcome: AiJobOutcome,
): Promise<boolean> {
  const updated = await withSystemTx((tx) =>
    tx
      .update(aiRequests)
      .set({
        status: outcome.ok ? "ready" : "failed",
        result: outcome.ok ? outcome.result : null,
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

const NOT_CALLED: AiJobOutcome = {
  ok: false,
  failureCode: "MODEL_ERROR",
  usage: NO_USAGE,
};

/** Runs one AI job: the checks and the bookkeeping around the feature's `work`. */
export async function runAiJob(
  requestId: string,
  kind: AiRequestKind,
  { isLastAttempt = false }: { isLastAttempt?: boolean },
  work: (input: AiJobInput) => Promise<AiJobOutcome>,
): Promise<AiJobResult> {
  try {
    const input = await prepare(requestId, kind);
    if (input === "skip") return "skipped";
    if (input === "refuse") {
      await finish(requestId, NOT_CALLED);
      return "not_called";
    }
    const outcome = await work(input);
    if (!(await finish(requestId, outcome))) return "skipped";
    log.info(
      {
        requestId,
        kind,
        status: outcome.ok ? "ready" : "failed",
        model: outcome.usage.model,
        costMicroUsd: outcome.usage.costMicroUsd,
      },
      "AI request finished",
    );
    return outcome.ok ? "ready" : "failed";
  } catch (err) {
    if (isLastAttempt) {
      log.error({ err, requestId, kind }, "AI job failed for good");
      await finish(requestId, NOT_CALLED).catch((finishErr: unknown) =>
        log.error({ err: finishErr, requestId }, "could not mark it failed"),
      );
    }
    throw err;
  }
}
