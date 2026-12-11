/**
 * Runs the attribute evaluation set through the REAL suggestion code (D17-A2): `suggestAttributes` from
 * src/server/ai/client.ts — the same prompt, JSON schema, call and output check the `ai.suggest` job uses. Nothing of
 * it is copied here; only the attribute definitions come from the seed data instead of the database.
 *
 * No database: a run writes no `ai_requests` row, so the platform's hourly limit and daily cap do not see it. It has
 * its own guard instead — calls go one after another, and before each one the run stops when the number of cases or
 * the money spent so far has reached its limit. The spend can pass the limit by at most one call. `delayMs` puts a
 * pause between two calls (never before the first, never after the last) for a provider with a requests-per-minute
 * limit; the pause is not part of a call's latency.
 *
 * Tests pass a fake `api`, like the client's own tests; only the CLI (run.ts) calls the real API.
 */
import { env } from "@/env.core";
import {
  suggestAttributes,
  type AiUsage,
  type MessagesApi,
} from "@/server/ai/client";
import { priceOf } from "@/server/ai/pricing";
import {
  flattenCategories,
  seedDefinitionsOf,
} from "@/server/db/seed/catalogue-data";
import { ATTRIBUTE_CASES, type AttributeCase } from "./cases";
import {
  scoreAttributeCase,
  summarise,
  type CaseScore,
  type Summary,
} from "./score";

export class EvalNotReady extends Error {}

/**
 * The model the run will use. Throws `EvalNotReady` — before any case — when there is no API key, no model, or a
 * model without a price in pricing.ts (the client would refuse every call). The key itself is never returned.
 */
export function assertReadyToRun(): string {
  // The provider the client picks (ADR 018): Claude when its key is set, otherwise Groq.
  let model: string | undefined;
  try {
    model = env.ANTHROPIC_API_KEY
      ? env.ANTHROPIC_MODEL
      : env.GROQ_API_KEY
        ? env.GROQ_MODEL
        : undefined;
  } catch {
    model = undefined;
  }
  if (!model) {
    throw new EvalNotReady(
      "ANTHROPIC_API_KEY and ANTHROPIC_MODEL (or, without them, GROQ_API_KEY and GROQ_MODEL) must be set (in .env) to run the evaluation. Nothing was called.",
    );
  }
  if (!priceOf(model)) {
    throw new EvalNotReady(
      `The model "${model}" has no price in src/server/ai/pricing.ts. Nothing was called.`,
    );
  }
  return model;
}

export type CaseResult = CaseScore & { latencyMs: number; usage: AiUsage };

export type EvalRun = {
  /** Cases in the set, run or not. */
  setSize: number;
  results: CaseResult[];
  /** Why the run ended before the last case (`null` = the whole set ran). */
  stoppedBy: "max_cases" | "max_cost" | null;
  /** The models that answered (a server-side fallback may be another one than `ANTHROPIC_MODEL`). */
  models: string[];
  inputTokens: number;
  outputTokens: number;
  /** The client's own cost of each call (pricing.ts), added up. */
  costMicroUsd: number;
  latencyMs: { median: number; max: number } | null;
  summary: Summary;
};

export type EvalOptions = {
  cases?: readonly AttributeCase[];
  /** A fake `beta.messages.create` (tests). Without it the client calls the real API. */
  api?: MessagesApi;
  maxCases?: number;
  maxCostMicroUsd: number;
  /** Milliseconds to wait between two calls (default 0: back to back). Never before the first call. */
  delayMs?: number;
  /** Waits that long (tests pass a fake, so nothing really waits). */
  sleep?: (ms: number) => Promise<void>;
  /** Milliseconds, for the latency (tests pass their own clock). */
  now?: () => number;
};

const realSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

function median(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export async function runAttributeEval(options: EvalOptions): Promise<EvalRun> {
  const cases = options.cases ?? ATTRIBUTE_CASES;
  const maxCases = options.maxCases ?? cases.length;
  const now = options.now ?? (() => performance.now());
  const delayMs = options.delayMs ?? 0;
  const sleep = options.sleep ?? realSleep;
  const flat = flattenCategories();

  const results: CaseResult[] = [];
  let costMicroUsd = 0;
  let stoppedBy: EvalRun["stoppedBy"] = null;
  for (const evalCase of cases) {
    if (results.length >= maxCases) {
      stoppedBy = "max_cases";
      break;
    }
    if (costMicroUsd >= options.maxCostMicroUsd) {
      stoppedBy = "max_cost";
      break;
    }
    // After the limits: a run that stops here does not wait first.
    if (delayMs > 0 && results.length > 0) await sleep(delayMs);
    const started = now();
    const outcome = await suggestAttributes(
      seedDefinitionsOf(evalCase.categoryPath, flat),
      evalCase.description,
      { api: options.api },
    );
    const latencyMs = now() - started;
    costMicroUsd += outcome.usage.costMicroUsd;
    results.push({
      ...scoreAttributeCase(evalCase, outcome),
      latencyMs,
      usage: outcome.usage,
    });
  }

  const latencies = results.map((r) => r.latencyMs).sort((a, b) => a - b);
  return {
    setSize: cases.length,
    results,
    stoppedBy,
    models: [
      ...new Set(
        results.flatMap((r) => (r.usage.model ? [r.usage.model] : [])),
      ),
    ],
    inputTokens: results.reduce((sum, r) => sum + r.usage.inputTokens, 0),
    outputTokens: results.reduce((sum, r) => sum + r.usage.outputTokens, 0),
    costMicroUsd,
    latencyMs:
      latencies.length === 0
        ? null
        : { median: median(latencies), max: latencies.at(-1)! },
    summary: summarise(results),
  };
}
