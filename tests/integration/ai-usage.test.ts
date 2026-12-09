/**
 * The AI limits (D17-B1 part 2, `src/server/ai/usage.ts`) on the real usage table `ai_requests` (migration 0012),
 * with RLS on: the hourly limit counts only the supplier's own recent rows; the daily cost cap counts every supplier's
 * cost since midnight in Podgorica, through `app.ai_cost_today_micro_usd()` — also for a supplier that cannot read the
 * other rows, and for the worker login.
 *
 * Fixture rows are inserted by the owner (RLS bypassed) with chosen `created_at` and cost; each test removes its rows.
 */
import { randomBytes, randomInt } from "node:crypto";
import { inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { env } from "@/env.core";
import {
  aiCostTodayMicroUsd,
  assertAiLimits,
  dailyCapReached,
  type AiRequestKind,
} from "@/server/ai/usage";
import { closeDb } from "@/server/db/client";
import * as schema from "@/server/db/schema";
import { withSystemTx, withTx } from "@/server/db/tx";
import type { Actor } from "@/server/domain/actor";
import { Conflict } from "@/server/domain/errors";

const ownerPool = new Pool({ connectionString: env.DATABASE_MIGRATE_URL });
const owner = drizzle(ownerPool, { schema });
const { aiRequests, orgProfiles } = schema;

const run = randomBytes(4).toString("hex");
const supplierA = `t_aiuA_${run}`;
const supplierB = `t_aiuB_${run}`;
const orgIds = [supplierA, supplierB];
const userA = `u_aiuA_${run}`;
const userB = `u_aiuB_${run}`;
const actorA: Actor = {
  userId: userA,
  orgId: supplierA,
  orgType: "supplier",
  role: "member",
};

/** A finished request of `org`, created `minutesAgo`, that cost `cost` µUSD. */
async function usage(
  org: string,
  user: string,
  minutesAgo: number,
  cost = 0,
  kind: AiRequestKind = "attribute_suggestion",
) {
  await owner.insert(aiRequests).values({
    orgId: org,
    requestedByUserId: user,
    kind,
    status: "ready",
    result: { fields: [], droppedCount: 0 },
    costMicroUsd: cost,
    createdAt: sql`now() - make_interval(mins => ${minutesAgo})`,
    finishedAt: sql`now()`,
  });
}

/** Everything in the table today except this file's rows (other test files may have left some). */
async function othersToday(): Promise<number> {
  return withSystemTx((tx) => aiCostTodayMicroUsd(tx));
}

async function reason(promise: Promise<unknown>): Promise<string | undefined> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(Conflict);
    return (error as Conflict).reason;
  }
  return undefined;
}

const check = (kind: AiRequestKind = "attribute_suggestion") =>
  withTx(actorA, (tx) => assertAiLimits(tx, actorA, kind));

beforeAll(async () => {
  await owner.insert(schema.user).values(
    [userA, userB].map((id) => ({
      id,
      name: id,
      email: `${id.toLowerCase()}@example.test`,
    })),
  );
  await owner
    .insert(schema.organization)
    .values(
      orgIds.map((id) => ({ id, name: id, slug: id, createdAt: new Date() })),
    );
  await owner.insert(orgProfiles).values(
    orgIds.map((id) => ({
      organizationId: id,
      type: "supplier" as const,
      status: "approved" as const,
      legalName: `Firma ${id}`,
      taxId: String(randomInt(10_000_000, 99_999_999)),
      addressLine: "Ulica 1",
      city: "Podgorica",
      postalCode: "81000",
      contactEmail: `${id}@example.test`,
    })),
  );
});

beforeEach(() => {
  vi.stubEnv("AI_HOURLY_LIMIT_PER_SUPPLIER", "3");
  vi.stubEnv("AI_DAILY_COST_CAP_USD_CENTS", "100000"); // effectively no cap, unless a test sets one
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await owner.delete(aiRequests).where(inArray(aiRequests.orgId, orgIds));
});

afterAll(async () => {
  await owner
    .delete(orgProfiles)
    .where(inArray(orgProfiles.organizationId, orgIds));
  await owner
    .delete(schema.organization)
    .where(inArray(schema.organization.id, orgIds));
  await owner
    .delete(schema.user)
    .where(inArray(schema.user.id, [userA, userB]));
  await ownerPool.end();
  await closeDb();
});

describe("hourly limit per organization and kind", () => {
  it("allows requests below the limit", async () => {
    await usage(supplierA, userA, 5);
    await usage(supplierA, userA, 10);
    await expect(check()).resolves.toBeUndefined();
  });

  it("refuses the request that would go over it: 409 AI_RATE_LIMITED", async () => {
    for (const minutes of [1, 20, 59]) await usage(supplierA, userA, minutes);
    expect(await reason(check())).toBe("AI_RATE_LIMITED");
  });

  it("counts only the last 60 minutes", async () => {
    for (const minutes of [61, 90, 600]) await usage(supplierA, userA, minutes);
    await usage(supplierA, userA, 1);
    await expect(check()).resolves.toBeUndefined();
  });

  it("counts only the supplier's own requests", async () => {
    for (const minutes of [1, 2, 3, 4]) await usage(supplierB, userB, minutes);
    await expect(check()).resolves.toBeUndefined();
  });

  it("counts each kind against its own limit (S3 suggestions, S4 searches)", async () => {
    vi.stubEnv("AI_SEARCH_HOURLY_LIMIT", "2");
    // Three suggestions fill the suggestion limit (3) but not the search limit.
    for (const minutes of [1, 2, 3]) await usage(supplierA, userA, minutes);
    expect(await reason(check("attribute_suggestion"))).toBe("AI_RATE_LIMITED");
    await expect(check("search_interpretation")).resolves.toBeUndefined();
    // Two searches fill the search limit.
    for (const minutes of [1, 2])
      await usage(supplierA, userA, minutes, 0, "search_interpretation");
    expect(await reason(check("search_interpretation"))).toBe(
      "AI_RATE_LIMITED",
    );
  });
});

describe("daily cost cap for the whole platform", () => {
  it("refuses once today's spend reaches the cap — counting other suppliers' cost: 409 AI_DAILY_CAP_REACHED", async () => {
    const before = await othersToday();
    // Cap = what is already spent + 1 cent (10 000 µUSD); B spends exactly that cent.
    vi.stubEnv(
      "AI_DAILY_COST_CAP_USD_CENTS",
      String(Math.ceil(before / 10_000) + 1),
    );
    const capMicro = (Math.ceil(before / 10_000) + 1) * 10_000;
    await usage(supplierB, userB, 1, capMicro - before - 1);
    await expect(check()).resolves.toBeUndefined(); // 1 µUSD below
    await usage(supplierB, userB, 1, 1);
    expect(await reason(check())).toBe("AI_DAILY_CAP_REACHED");
  });

  it("A cannot read B's rows, yet the day total it gets includes B's cost", async () => {
    const before = await othersToday();
    await usage(supplierB, userB, 1, 12_345);
    const seenByA = await withTx(actorA, async (tx) => ({
      rows: await tx.select().from(aiRequests),
      total: await aiCostTodayMicroUsd(tx),
    }));
    expect(seenByA.rows.filter((r) => r.orgId === supplierB)).toHaveLength(0);
    expect(seenByA.total).toBe(before + 12_345);
  });

  it("counts only today in Podgorica: a request from before midnight is yesterday's", async () => {
    const before = await othersToday();
    const minutesSinceMidnight = Number(
      (
        await owner.execute<{ m: string }>(
          sql`select floor(extract(epoch from now() - (date_trunc('day', now() at time zone 'Europe/Podgorica') at time zone 'Europe/Podgorica')) / 60)::text as m`,
        )
      ).rows[0]!.m,
    );
    await usage(supplierB, userB, minutesSinceMidnight + 2, 50_000);
    expect(await othersToday()).toBe(before);
  });

  it("the worker sees the same total (dailyCapReached runs as the worker before the call)", async () => {
    vi.stubEnv("AI_DAILY_COST_CAP_USD_CENTS", "0");
    expect(await withSystemTx((tx) => dailyCapReached(tx))).toBe(true);
  });
});
