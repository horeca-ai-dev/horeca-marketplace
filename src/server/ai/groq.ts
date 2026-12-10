/**
 * Groq — the FALLBACK AI provider (ADR 018): used only when `ANTHROPIC_API_KEY` is not set and `GROQ_API_KEY` is.
 * `callModel` (client.ts) decides; this module makes the HTTP call and reads the answer — nothing else calls it.
 *
 * Groq's chat completions API is OpenAI-compatible, so it is called with plain `fetch` (no SDK, no new dependency):
 *   POST https://api.groq.com/openai/v1/chat/completions, `Authorization: Bearer <key>`
 *   JSON object mode (`response_format: { type: "json_object" }`) with the feature's JSON schema written into the system
 *   prompt. NOT Groq's strict `json_schema`: Groq checks it only AFTER the model has written the answer and then refuses
 *   the whole answer (400 `json_validate_failed` — seen in the first real test, where `openai/gpt-oss-120b` wrote `null`
 *   for an empty list; issue 353). Our own checks of the answer (each feature's Zod schema) stay the validation.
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
  /**
   * `status` null = no HTTP answer (network) or an answer of the wrong shape. `code` = Groq's error code (e.g.
   * `json_validate_failed`), safe to log — never its message, which may quote the request.
   */
  | { kind: "error"; status: number | null; code: string | null };

const tokens = z.number().int().nonnegative();
const errorSchema = z.object({
  error: z.object({ code: z.string().max(100).optional() }),
});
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

/** The request body: the same system prompt and user message the Claude call sends, the JSON schema in the prompt. */
export function groqRequestBody(call: ModelCall, settings: GroqSettings) {
  const system = `${call.system}

Answer with ONE JSON object that matches this JSON schema exactly — every property present, [] for an empty list, null only where the schema allows it:
${JSON.stringify(call.schema)}`;
  return {
    model: settings.model,
    max_completion_tokens: settings.maxTokens,
    reasoning_effort: "low",
    include_reasoning: false,
    response_format: { type: "json_object" },
    messages: [
      { role: "system", content: system },
      { role: "user", content: call.user },
    ],
  };
}

/** Groq's error code from a refused request's body, or null. */
async function errorCodeOf(response: Response): Promise<string | null> {
  try {
    const parsed = errorSchema.safeParse(await response.json());
    return parsed.success ? (parsed.data.error.code ?? null) : null;
  } catch {
    return null;
  }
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
      result: timedOut
        ? { kind: "timeout" }
        : { kind: "error", status: null, code: null },
      retry: true,
    };
  }
  if (!response.ok) {
    return {
      result: {
        kind: "error",
        status: response.status,
        code: await errorCodeOf(response),
      },
      retry: response.status >= 500,
    };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return {
      result: { kind: "error", status: null, code: null },
      retry: false,
    };
  }
  const parsed = completionSchema.safeParse(body);
  if (!parsed.success) {
    return {
      result: { kind: "error", status: null, code: null },
      retry: false,
    };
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
