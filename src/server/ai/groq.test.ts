/**
 * The Groq fallback provider (ADR 018) through `callModel` / `suggestAttributes`, with a FAKE `fetch`: CI never calls
 * Groq. What is sent, the provider choice, the happy path and its cost, and every failure → the same codes as Claude.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { aiProviderOf, callModel, suggestAttributes } from "./client";
import { GROQ_CHAT_URL, groqChat } from "./groq";
import { attributeOutputSchema } from "./prompt";
import { TRAY_DEFINITIONS } from "./testing";

type Sent = { url: string; init: RequestInit };

const completion = (
  content: string,
  over: { finish_reason?: string; model?: string } = {},
) => ({
  id: "chatcmpl-1",
  object: "chat.completion",
  model: over.model ?? "openai/gpt-oss-120b",
  choices: [
    {
      index: 0,
      message: { role: "assistant", content },
      finish_reason: over.finish_reason ?? "stop",
    },
  ],
  usage: { prompt_tokens: 1000, completion_tokens: 1000, total_tokens: 2000 },
});

/** A fake `fetch` answering each call with the next of `answers` (a Response, or an Error to throw). */
function fakeFetch(...answers: (Response | Error)[]) {
  const sent: Sent[] = [];
  const groqFetch = ((url: string, init: RequestInit) => {
    sent.push({ url, init });
    const next = answers[Math.min(sent.length, answers.length) - 1]!;
    return next instanceof Error
      ? Promise.reject(next)
      : Promise.resolve(next.clone());
  }) as unknown as typeof fetch;
  return { groqFetch, sent };
}
const ok = (body: unknown) => Response.json(body);
const status = (code: number) =>
  Response.json(
    { error: { message: "x", type: "invalid_request_error" } },
    {
      status: code,
    },
  );

const CALL = {
  system: "Answer in JSON.",
  user: "frižider 300 l",
  schema: { type: "object", properties: {}, additionalProperties: false },
};

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("GROQ_API_KEY", "test-groq-key");
  vi.stubEnv("GROQ_MODEL", "openai/gpt-oss-120b");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the provider", () => {
  it("Claude when ANTHROPIC_API_KEY is set, otherwise Groq; a test's fake picks its own", () => {
    expect(aiProviderOf({})).toBe("groq");
    vi.stubEnv("ANTHROPIC_API_KEY", "test-anthropic-key");
    expect(aiProviderOf({})).toBe("anthropic");
    expect(aiProviderOf({ groqFetch: fetch })).toBe("groq");
  });
});

describe("callModel through Groq", () => {
  it("sends the model, JSON object mode with the schema in the system prompt, low reasoning without the reasoning text, the key as a Bearer token", async () => {
    const { groqFetch, sent } = fakeFetch(ok(completion("{}")));
    await suggestAttributes(
      TRAY_DEFINITIONS,
      "Mat tacna, pišite na prodaja@firma.me",
      { groqFetch },
    );
    expect(sent).toHaveLength(1);
    expect(sent[0]!.url).toBe(GROQ_CHAT_URL);
    expect(sent[0]!.init.method).toBe("POST");
    expect(
      (sent[0]!.init.headers as Record<string, string>).authorization,
    ).toBe("Bearer test-groq-key");
    const body = JSON.parse(sent[0]!.init.body as string) as Record<
      string,
      unknown
    >;
    expect(body).toMatchObject({
      model: "openai/gpt-oss-120b",
      reasoning_effort: "low",
      include_reasoning: false,
      // Not Groq's strict json_schema: it checks only after writing and refuses the whole answer (issue 353).
      response_format: { type: "json_object" },
    });
    // The schema goes into the system prompt instead; our own checks stay the validation.
    const [system, user] = body.messages as { role: string; content: string }[];
    expect(system!.role).toBe("system");
    expect(system!.content).toContain("JSON");
    expect(system!.content).toContain(
      JSON.stringify(attributeOutputSchema(TRAY_DEFINITIONS)),
    );
    expect(user!.role).toBe("user");
    expect(JSON.stringify(body.messages)).not.toContain("prodaja@firma.me");
  });

  it("answers the parsed JSON with the model's usage and cost (33 / 71 US cents per million tokens)", async () => {
    const { groqFetch } = fakeFetch(ok(completion('{"q":"frižider"}')));
    expect(await callModel(CALL, { groqFetch })).toEqual({
      ok: true,
      answer: { q: "frižider" },
      usage: {
        model: "openai/gpt-oss-120b",
        inputTokens: 1000,
        outputTokens: 1000,
        // ⌈(1000 × 33 + 1000 × 71) / 100⌉ µUSD
        costMicroUsd: 1040,
      },
    });
  });

  it("cut off (finish_reason length) or not JSON → INVALID_OUTPUT, with the usage counted", async () => {
    for (const answer of [
      completion("{}", { finish_reason: "length" }),
      completion("not json"),
    ]) {
      const reply = await callModel(CALL, {
        groqFetch: fakeFetch(ok(answer)).groqFetch,
      });
      expect(reply).toMatchObject({
        ok: false,
        failureCode: "INVALID_OUTPUT",
        usage: { inputTokens: 1000, outputTokens: 1000 },
      });
    }
  });

  it("429 (rate limit) or 401 → MODEL_ERROR at once, not asked again", async () => {
    for (const code of [429, 401]) {
      const { groqFetch, sent } = fakeFetch(status(code));
      expect(await callModel(CALL, { groqFetch })).toMatchObject({
        ok: false,
        failureCode: "MODEL_ERROR",
      });
      expect(sent).toHaveLength(1);
    }
  });

  it("a 5xx or a network error is asked once more: then the answer, or MODEL_ERROR", async () => {
    const recovered = fakeFetch(status(503), ok(completion("{}")));
    expect(
      await callModel(CALL, { groqFetch: recovered.groqFetch }),
    ).toMatchObject({ ok: true, answer: {} });
    expect(recovered.sent).toHaveLength(2);

    const down = fakeFetch(new TypeError("fetch failed"));
    expect(await callModel(CALL, { groqFetch: down.groqFetch })).toMatchObject({
      ok: false,
      failureCode: "MODEL_ERROR",
    });
    expect(down.sent).toHaveLength(2);
  });

  it("no answer in time (twice) → TIMEOUT", async () => {
    const timeout = new DOMException("timed out", "TimeoutError");
    const { groqFetch, sent } = fakeFetch(timeout);
    expect(await callModel(CALL, { groqFetch })).toMatchObject({
      ok: false,
      failureCode: "TIMEOUT",
    });
    expect(sent).toHaveLength(2);
  });

  it("a refused request answers Groq's error code (logged; never its message, which may quote the request)", async () => {
    const refused = Response.json(
      {
        error: {
          message: "Generated JSON does not match … kolica …",
          type: "invalid_request_error",
          code: "json_validate_failed",
        },
      },
      { status: 400 },
    );
    const { groqFetch } = fakeFetch(refused);
    expect(
      await groqChat(CALL, {
        apiKey: "k",
        model: "openai/gpt-oss-120b",
        maxTokens: 10,
        timeoutMs: 1000,
        fetch: groqFetch,
      }),
    ).toEqual({ kind: "error", status: 400, code: "json_validate_failed" });
  });

  it("an answer of the wrong shape → MODEL_ERROR", async () => {
    const { groqFetch } = fakeFetch(ok({ choices: [] }));
    expect(await callModel(CALL, { groqFetch })).toMatchObject({
      ok: false,
      failureCode: "MODEL_ERROR",
    });
  });

  it("no GROQ_MODEL, or a model without a price → MODEL_ERROR, nothing called", async () => {
    for (const model of ["", "llama-unknown"]) {
      vi.stubEnv("GROQ_MODEL", model);
      const { groqFetch, sent } = fakeFetch(ok(completion("{}")));
      expect(await callModel(CALL, { groqFetch })).toMatchObject({
        ok: false,
        failureCode: "MODEL_ERROR",
      });
      expect(sent).toHaveLength(0);
    }
  });
});
