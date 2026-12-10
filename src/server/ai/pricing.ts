/**
 * What one AI API call cost (stretch S3, D17-B1) — for the daily cost cap (`ai_requests.cost_micro_usd`).
 *
 * Prices: Anthropic (and, for the fallback provider of ADR 018, Groq) list prices in US cents per million tokens (claude-api skill, model table cached 2026-11-03;
 * **verify** on https://platform.claude.com/docs/en/about-claude/pricing before the demo). The API bills USD, so the
 * cap is in USD; this is not platform money and does not go through money.ts.
 *
 * Unit: micro-US-dollars (µUSD, 1 USD = 1 000 000), integers. With prices in cents per million tokens one token costs
 * `cents / 100` µUSD, so a call costs ⌈(input × in + output × out) / 100⌉ µUSD — rounded UP, so the cap is never
 * under-counted.
 *
 * A model that is not in the table is not called at all (the client refuses): an unknown price would make the cap
 * meaningless. A server-side fallback may answer with another model; if that one is unknown, the most expensive
 * known price is charged.
 */

export type ModelPrice = {
  /** US cents per million input tokens (cache writes and reads are charged as input — never less than they cost). */
  inputCentsPerMTok: number;
  /** US cents per million output tokens (thinking included). */
  outputCentsPerMTok: number;
};

export const MODEL_PRICES: Readonly<Record<string, ModelPrice>> = {
  "claude-opus-5-5": { inputCentsPerMTok: 400, outputCentsPerMTok: 2000 },
  "claude-opus-5": { inputCentsPerMTok: 500, outputCentsPerMTok: 2500 },
  "claude-opus-4-8": { inputCentsPerMTok: 500, outputCentsPerMTok: 2500 },
  "claude-sonnet-5-5": { inputCentsPerMTok: 200, outputCentsPerMTok: 1000 },
  "claude-sonnet-5": { inputCentsPerMTok: 200, outputCentsPerMTok: 1000 },
  "claude-haiku-5-5": { inputCentsPerMTok: 10, outputCentsPerMTok: 50 },
  // Groq, the fallback provider (ADR 018): console.groq.com/docs/models, read 10.12.2026 — **verify** before the demo.
  "openai/gpt-oss-120b": { inputCentsPerMTok: 33, outputCentsPerMTok: 71 },
  "openai/gpt-oss-20b": { inputCentsPerMTok: 17, outputCentsPerMTok: 36 },
};

/** The highest input and output price in the table: what an unknown fallback model is charged. */
export const HIGHEST_PRICE: ModelPrice = {
  inputCentsPerMTok: Math.max(
    ...Object.values(MODEL_PRICES).map((p) => p.inputCentsPerMTok),
  ),
  outputCentsPerMTok: Math.max(
    ...Object.values(MODEL_PRICES).map((p) => p.outputCentsPerMTok),
  ),
};

export function priceOf(model: string): ModelPrice | null {
  return Object.hasOwn(MODEL_PRICES, model) ? MODEL_PRICES[model]! : null;
}

/** The cost of one call in µUSD, rounded up. Token counts must be non-negative integers. */
export function costMicroUsd(
  price: ModelPrice,
  inputTokens: number,
  outputTokens: number,
): number {
  if (
    !Number.isSafeInteger(inputTokens) ||
    !Number.isSafeInteger(outputTokens) ||
    inputTokens < 0 ||
    outputTokens < 0
  ) {
    throw new Error("token counts must be non-negative integers");
  }
  const hundredths =
    inputTokens * price.inputCentsPerMTok +
    outputTokens * price.outputCentsPerMTok;
  return Math.ceil(hundredths / 100);
}

/** The cap from `AI_DAILY_COST_CAP_USD_CENTS` in µUSD (1 cent = 10 000 µUSD). */
export function capMicroUsd(capUsdCents: number): number {
  return capUsdCents * 10_000;
}
