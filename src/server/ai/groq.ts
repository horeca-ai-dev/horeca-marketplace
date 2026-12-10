/**
 * Groq — the FALLBACK AI provider (ADR 018): used only when `ANTHROPIC_API_KEY` is not set and `GROQ_API_KEY` is.
 * `callModel` (client.ts) decides; this module makes the HTTP call and reads the answer — nothing else calls it.
 *
 * Groq's chat completions API is OpenAI-compatible, so it is called with plain `fetch` (no SDK, no new dependency):
 *   POST https://api.groq.com/openai/v1/chat/completions, `Authorization: Bearer <key>`
 *   structured output: `response_format: { type: "json_schema", json_schema: { name, strict: true, schema } }` — our
 *   schemas already follow strict mode's rules (every property required, `additionalProperties: false`, null through
 *   `anyOf`); supported on `openai/gpt-oss-120b` and `openai/gpt-oss-20b` (Groq docs, read 10.12.2026 — verify).
 *   These are reasoning models: `reasoning_effort: "low"` (as with Claude) and `include_reasoning: false`, so the
 *   answer's `content` is the JSON alone.
 * One retry after a network error, a timeout or a 5xx (as the Anthropic SDK does); never after a 4xx — 429 is Groq's
 * rate limit, and asking again at once does not help. The key is never logged; neither is the user's text. Groq's
 * answer is untrusted: its shape is checked here, its JSON by each feature's own schema.
 */
import { z } from "zod";
import type { ModelCall } from "./client";

export const GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions";

export type GroqSettings = {
  apiKey: string;
  model: string;
  maxTokens: number;
  timeoutMs: number;
  /** Tests pass a fake; CI never calls Groq. */
  fetch?: typeof fetch;
};

export type GroqResult =
  | {
      kind: "answer";
      model: string;
      content: string;
      finishReason: string | null;
      promptTokens: number;
      completionTokens: number;
    }
  | { kind: "timeout" }
  /** `status` null = no HTTP answer (network) or an answer of the wrong shape. */
  | { kind: "error"; status: number | null };

const tokens = z.number().int().nonnegative();
const completionSchema = z.object({
  model: z.string().min(1),
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string().nullable() }),
        finish_reason: z.string().nullable(),
      }),
    )
    .min(1),
  usage: z.object({ prompt_tokens: tokens, completion_tokens: tokens }),
});

/** The request body: the same system prompt, user message and JSON schema the Claude call sends. */
export function groqRequestBody(call: ModelCall, settings: GroqSettings) {
  return {
    model: settings.model,
    max_completion_tokens: settings.maxTokens,
    reasoning_effort: "low",
    include_reasoning: false,
    response_format: {
      type: "json_schema",
      json_schema: { name: "answer", strict: true, schema: call.schema },
    },
    messages: [
      { role: "system", content: call.system },
      { role: "user", content: call.user },
    ],
  };
}

async function attempt(
  call: ModelCall,
  settings: GroqSettings,
): Promise<{ result: GroqResult; retry: boolean }> {
  let response: Response;
  try {
    response = await (settings.fetch ?? fetch)(GROQ_CHAT_URL, {
      method: "POST",
      headers: {
        authorization: `Bearer ${settings.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(groqRequestBody(call, settings)),
      signal: AbortSignal.timeout(settings.timeoutMs),
    });
  } catch (err) {
    const timedOut =
      err instanceof Error &&
      (err.name === "TimeoutError" || err.name === "AbortError");
    return {
      result: timedOut ? { kind: "timeout" } : { kind: "error", status: null },
      retry: true,
    };
  }
  if (!response.ok) {
    return {
      result: { kind: "error", status: response.status },
      retry: response.status >= 500,
    };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { result: { kind: "error", status: null }, retry: false };
  }
  const parsed = completionSchema.safeParse(body);
  if (!parsed.success) {
    return { result: { kind: "error", status: null }, retry: false };
  }
  const [choice] = parsed.data.choices;
  return {
    result: {
      kind: "answer",
      model: parsed.data.model,
      content: choice!.message.content ?? "",
      finishReason: choice!.finish_reason,
      promptTokens: parsed.data.usage.prompt_tokens,
      completionTokens: parsed.data.usage.completion_tokens,
    },
    retry: false,
  };
}

/** One structured-output call to Groq, with at most one retry (see the header). Never throws. */
export async function groqChat(
  call: ModelCall,
  settings: GroqSettings,
): Promise<GroqResult> {
  const first = await attempt(call, settings);
  return first.retry ? (await attempt(call, settings)).result : first.result;
}
