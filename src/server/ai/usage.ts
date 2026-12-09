/**
 * The AI limits (stretch S3, D17-B1), counted in the usage table `ai_requests` — no Redis (permissions.md §5).
 *
 *   - per supplier: at most `AI_HOURLY_LIMIT_PER_SUPPLIER` requests in the last 60 minutes (every request counts,
 *     failed ones too — the limit protects the API, not the result)
 *   - the whole platform: at most `AI_DAILY_COST_CAP_USD_CENTS` spent since midnight in Podgorica, summed by
 *     `app.ai_cost_today_micro_usd()` (a supplier cannot read other suppliers' rows, the function returns the total
 *     only)
 *
 * `assertAiLimits` runs in the request's transaction BEFORE its row is inserted (`requestAttributeSuggestion`), under a lock per supplier, so
 * two requests at once cannot both pass the last free slot. The cost cap is checked again by the worker right before
 * the call (`dailyCapReached`): requests already in flight may overshoot the cap by their own cost (accepted — a few
 * cents).
 */
import { and, count, eq, gt, sql } from "drizzle-orm";
import { env } from "@/env.core";
import { aiRequests } from "@/server/db/schema";
import type { Tx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { Conflict } from "@/server/domain/errors";
import { capMicroUsd } from "./pricing";

/** 409 AI_DISABLED while the AI features are off (`AI_ENABLED=false`: the default, and production). */
export function assertAiEnabled(): void {
  if (!env.AI_ENABLED) {
    throw new Conflict("AI features are switched off.", {
      reason: "AI_DISABLED",
    });
  }
}

/** The platform's AI spend today in µUSD (works for the web and the worker login). */
export async function aiCostTodayMicroUsd(tx: Tx): Promise<number> {
  const result = await tx.execute<{ total: string }>(
    sql`select app.ai_cost_today_micro_usd()::text as total`,
  );
  return Number(result.rows[0]?.total ?? 0);
}

export async function dailyCapReached(tx: Tx): Promise<boolean> {
  return (
    (await aiCostTodayMicroUsd(tx)) >=
    capMicroUsd(env.AI_DAILY_COST_CAP_USD_CENTS)
  );
}

/** 409 AI_RATE_LIMITED / AI_DAILY_CAP_REACHED when the actor's supplier may not ask for another suggestion now. */
export async function assertAiLimits(tx: Tx, actor: Actor): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`ai:${actor.orgId}`}))`,
  );
  const [recent] = await tx
    .select({ n: count() })
    .from(aiRequests)
    .where(
      and(
        eq(aiRequests.supplierOrgId, actor.orgId),
        gt(aiRequests.createdAt, sql`now() - interval '1 hour'`),
      ),
    );
  if ((recent?.n ?? 0) >= env.AI_HOURLY_LIMIT_PER_SUPPLIER) {
    throw new Conflict(
      "Too many AI suggestions in the last hour. Fill in the attributes by hand or try again later.",
      { reason: "AI_RATE_LIMITED" },
    );
  }
  if (await dailyCapReached(tx)) {
    throw new Conflict(
      "AI suggestions are used up for today. Fill in the attributes by hand.",
      { reason: "AI_DAILY_CAP_REACHED" },
    );
  }
}
