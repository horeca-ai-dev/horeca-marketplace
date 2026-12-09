/**
 * The AI limits (stretch S3 / S4), counted in the usage table `ai_requests` — no Redis (permissions.md §5).
 *
 *   - per organization and kind, in the last 60 minutes: `AI_HOURLY_LIMIT_PER_SUPPLIER` attribute suggestions (S3),
 *     `AI_SEARCH_HOURLY_LIMIT` search interpretations (S4) — every request counts, failed ones too (the limit protects
 *     the API, not the result)
 *   - the whole platform: at most `AI_DAILY_COST_CAP_USD_CENTS` spent since midnight in Podgorica, summed by
 *     `app.ai_cost_today_micro_usd()` (nobody but the platform reads other organizations' rows; the function returns
 *     the total only)
 *
 * `assertAiLimits` runs in the request's transaction BEFORE its row is inserted, under a lock per organization, so two
 * requests at once cannot both pass the last free slot. The cost cap is checked again by the worker right before the
 * call (`dailyCapReached`): requests already in flight may overshoot the cap by their own cost (accepted — a few
 * cents).
 */
import { and, count, eq, gt, sql } from "drizzle-orm";
import { env } from "@/env.core";
import { aiRequestKind, aiRequests } from "@/server/db/schema";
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

export type AiRequestKind = (typeof aiRequestKind.enumValues)[number];

const HOURLY_LIMIT: Record<AiRequestKind, () => number> = {
  attribute_suggestion: () => env.AI_HOURLY_LIMIT_PER_SUPPLIER,
  search_interpretation: () => env.AI_SEARCH_HOURLY_LIMIT,
};

/** 409 AI_RATE_LIMITED / AI_DAILY_CAP_REACHED when the actor's organization may not ask for another `kind` now. */
export async function assertAiLimits(
  tx: Tx,
  actor: Actor,
  kind: AiRequestKind,
): Promise<void> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`ai:${actor.orgId}`}))`,
  );
  const [recent] = await tx
    .select({ n: count() })
    .from(aiRequests)
    .where(
      and(
        eq(aiRequests.orgId, actor.orgId),
        eq(aiRequests.kind, kind),
        gt(aiRequests.createdAt, sql`now() - interval '1 hour'`),
      ),
    );
  if ((recent?.n ?? 0) >= HOURLY_LIMIT[kind]()) {
    throw new Conflict(
      "Too many AI requests in the last hour. Try again later.",
      { reason: "AI_RATE_LIMITED" },
    );
  }
  if (await dailyCapReached(tx)) {
    throw new Conflict("The AI features are used up for today.", {
      reason: "AI_DAILY_CAP_REACHED",
    });
  }
}
