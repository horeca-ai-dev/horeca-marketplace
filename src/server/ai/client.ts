/**
 * The server-side AI client (stretch S3 / S4). The ONLY place that calls an AI API; only the worker calls it (the
 * `ai.suggest` and `ai.search` jobs) — never a web request, never inside a transaction (rule 11).
 *
 * Provider (ADR 018): Claude when `ANTHROPIC_API_KEY` is set (with `ANTHROPIC_MODEL`); otherwise Groq, the fallback,
 * when `GROQ_API_KEY` is set (with `GROQ_MODEL`; the call itself is in groq.ts). With `AI_ENABLED=true` one of the two
 * pairs is required (env.core.ts). Keys are never logged; neither is the user's text.
 *
 * `callModel` makes one call: structured JSON output (the feature's schema), effort `low` (extraction is a simple job;
 * thinking cannot be switched off on Claude Opus 5.5), a server-side fallback model if the first one refuses
 * (`fallbacks: "default"`, beta), 20 s timeout with one SDK retry. It never throws for an expected failure — it
 * answers a failure code, so the request ends `failed` and the screen falls back (manual entry, plain search):
 *   MODEL_ERROR    — no price for the model (not called), an API error, a refusal
 *   TIMEOUT        — no answer in time (after the retry)
 *   INVALID_OUTPUT — cut off (max_tokens) or not JSON; each feature adds its own check of the answer
 * Usage and cost are returned in every case the API answered, so the cap counts failed calls too.
 *
 * Tests pass their own `api` (a fake `beta.messages.create`) or `groqFetch` (a fake `fetch`), which also picks the
 * provider: CI never calls a real API.
 */
import Anthropic from "@anthropic-ai/sdk";
import { env } from "@/env.core";
import type { AiFailureCode } from "@/lib/schemas/ai-suggestion";
import type { AttributeDefinition } from "@/server/domain/attributes";
import { getLogger } from "@/server/logger";
import { groqChat } from "./groq";
import { checkSuggestion, type CheckedSuggestion } from "./output";
import { HIGHEST_PRICE, costMicroUsd, priceOf } from "./pricing";
import {
  ATTRIBUTE_SYSTEM_PROMPT,
  attributeOutputSchema,
  attributeUserMessage,
} from "./prompt";

const log = getLogger("ai-client");

export const AI_TIMEOUT_MS = 20_000;
const MAX_TOKENS = 4096;

export type AiUsage = {
  /** The model that answered (null when nothing was called). */
  model: string | null;
  inputTokens: number;
  outputTokens: number;
  costMicroUsd: number;
};

export type SuggestionOutcome =
  ({ ok: true; usage: AiUsage } & CheckedSuggestion) | Failure;

/** `client.beta.messages.create`, non-streaming — the one method this module uses (tests pass a fake). */
export type MessagesApi = {
  create(
    params: Anthropic.Beta.Messages.MessageCreateParamsNonStreaming,
  ): Promise<Anthropic.Beta.Messages.BetaMessage>;
};

let defaultApi: MessagesApi | undefined;
function realApi(): MessagesApi {
  defaultApi ??= new Anthropic({
    apiKey: env.ANTHROPIC_API_KEY,
    timeout: AI_TIMEOUT_MS,
    maxRetries: 1,
  }).beta.messages;
  return defaultApi;
}

/** Usage of a request that called nothing. */
export const NO_USAGE: AiUsage = {
  model: null,
  inputTokens: 0,
  outputTokens: 0,
  costMicroUsd: 0,
};

function usageOf(message: Anthropic.Beta.Messages.BetaMessage): AiUsage {
  const u = message.usage;
  const inputTokens =
    u.input_tokens +
    (u.cache_creation_input_tokens ?? 0) +
    (u.cache_read_input_tokens ?? 0);
  const price = priceOf(message.model) ?? HIGHEST_PRICE;
  return {
    model: message.model,
    inputTokens,
    outputTokens: u.output_tokens,
    costMicroUsd: costMicroUsd(price, inputTokens, u.output_tokens),
  };
}

type Failure = { ok: false; failureCode: AiFailureCode; usage: AiUsage };

function failed(failureCode: AiFailureCode, usage: AiUsage): Failure {
  log.warn(
    { failureCode, model: usage.model, outputTokens: usage.outputTokens },
    "AI call failed",
  );
  return { ok: false, failureCode, usage };
}

/** One structured-output call: the system prompt, the user message, the JSON schema the answer must follow. */
export type ModelCall = {
  system: string;
  user: string;
  schema: Record<string, unknown>;
};

/** The parsed JSON answer (still untrusted — each feature checks it with its own schema), or a failure code. */
export type ModelReply =
  { ok: true; answer: unknown; usage: AiUsage } | Failure;

/** How a call reaches the model: a fake for tests, else the provider env chooses. */
export type CallOptions = { api?: MessagesApi; groqFetch?: typeof fetch };

/** Claude when its key is set (or a test passes `api`), else Groq (ADR 018). */
export function aiProviderOf(options: CallOptions): "anthropic" | "groq" {
  if (options.api) return "anthropic";
  if (options.groqFetch) return "groq";
  return env.ANTHROPIC_API_KEY ? "anthropic" : "groq";
}

/** The JSON text of an answer → the parsed answer, or INVALID_OUTPUT. */
function parsedReply(text: string, usage: AiUsage): ModelReply {
  try {
    return { ok: true, answer: JSON.parse(text) as unknown, usage };
  } catch {
    return failed("INVALID_OUTPUT", usage);
  }
}

/** The Groq branch of `callModel`: the same checks and failure codes as the Claude branch. */
async function callGroq(
  call: ModelCall,
  groqFetch: typeof fetch | undefined,
): Promise<ModelReply> {
  const model = env.GROQ_MODEL;
  const apiKey = env.GROQ_API_KEY;
  if (!apiKey || !model || !priceOf(model)) {
    log.error(
      { model },
      "GROQ_API_KEY / GROQ_MODEL missing, or GROQ_MODEL has no price in src/server/ai/pricing.ts: not called",
    );
    return failed("MODEL_ERROR", NO_USAGE);
  }
  const result = await groqChat(call, {
    apiKey,
    model,
    maxTokens: MAX_TOKENS,
    timeoutMs: AI_TIMEOUT_MS,
    fetch: groqFetch,
  });
  if (result.kind === "timeout") return failed("TIMEOUT", NO_USAGE);
  if (result.kind === "error") {
    // The status and Groq's error code only: its error text may quote the request.
    log.error(
      { status: result.status, code: result.code },
      "Groq API call failed",
    );
    return failed("MODEL_ERROR", NO_USAGE);
  }
  const price = priceOf(result.model) ?? HIGHEST_PRICE;
  const usage: AiUsage = {
    model: result.model,
    inputTokens: result.promptTokens,
    outputTokens: result.completionTokens,
    costMicroUsd: costMicroUsd(
      price,
      result.promptTokens,
      result.completionTokens,
    ),
  };
  if (result.finishReason === "length") return failed("INVALID_OUTPUT", usage);
  return parsedReply(result.content, usage);
}

/**
 * Calls the model once and parses its JSON answer. Never throws for an expected failure (see the header); usage and
 * cost are returned whenever the API answered.
 */
export async function callModel(
  call: ModelCall,
  options: CallOptions = {},
): Promise<ModelReply> {
  if (aiProviderOf(options) === "groq") {
    return callGroq(call, options.groqFetch);
  }
  const model = env.ANTHROPIC_MODEL;
  if (!priceOf(model)) {
    log.error(
      { model },
      "ANTHROPIC_MODEL has no price in src/server/ai/pricing.ts: not called",
    );
    return failed("MODEL_ERROR", NO_USAGE);
  }

  let message: Anthropic.Beta.Messages.BetaMessage;
  try {
    message = await (options.api ?? realApi()).create({
      model,
      max_tokens: MAX_TOKENS,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: {
        effort: "low",
        format: { type: "json_schema", schema: call.schema },
      },
      system: call.system,
      messages: [{ role: "user", content: call.user }],
    });
  } catch (err) {
    if (err instanceof Anthropic.APIConnectionTimeoutError) {
      return failed("TIMEOUT", NO_USAGE);
    }
    // Every other failure (API error, connection, a bug in the call) ends the same way for the user; the log keeps
    // the details. The SDK's error message never contains the key.
    log.error({ err }, "AI API call failed");
    return failed("MODEL_ERROR", NO_USAGE);
  }

  const usage = usageOf(message);
  if (message.stop_reason === "refusal") return failed("MODEL_ERROR", usage);
  if (message.stop_reason === "max_tokens") {
    return failed("INVALID_OUTPUT", usage);
  }

  const text = message.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
  return parsedReply(text, usage);
}

/** S3: attribute values for a product description, checked against the category's attribute schema. */
export async function suggestAttributes(
  definitions: readonly AttributeDefinition[],
  description: string,
  options: CallOptions = {},
): Promise<SuggestionOutcome> {
  const reply = await callModel(
    {
      system: ATTRIBUTE_SYSTEM_PROMPT,
      user: attributeUserMessage(definitions, description),
      schema: attributeOutputSchema(definitions),
    },
    options,
  );
  if (!reply.ok) return reply;
  const checked = checkSuggestion(definitions, reply.answer);
  if (!checked || (checked.fields.length === 0 && checked.droppedCount > 0)) {
    return failed("INVALID_OUTPUT", reply.usage);
  }
  return { ok: true, usage: reply.usage, ...checked };
}
