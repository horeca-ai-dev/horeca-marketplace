/**
 * The Claude client with a FAKE API (CI never calls the real one). The failure modes D17-B2 lists — invalid JSON,
 * off-schema values, prompt injection, timeout — are tested end to end through the job in
 * tests/integration/ai-suggestions.test.ts; here: what is sent, the happy path, and the cost.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { suggestAttributes, type MessagesApi } from "./client";
import { TRAY_DEFINITIONS } from "./testing";

type Params = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;

/** A fake `beta.messages.create` that records the request and answers `text` (from `model`). */
function fakeApi(text: string, model = "claude-opus-5-5") {
  const calls: Params[] = [];
  const api: MessagesApi = {
    create: (params) => {
      calls.push(params);
      return Promise.resolve({
        model,
        stop_reason: "end_turn",
        content: [{ type: "text", text }],
        usage: {
          input_tokens: 1000,
          output_tokens: 1000,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 500,
        },
      } as unknown as Anthropic.Beta.Messages.BetaMessage);
    },
  };
  return { api, calls };
}

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_MODEL", "claude-opus-5-5");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("suggestAttributes", () => {
  it("sends the model from env, low effort, the JSON schema, a fallback, and the scrubbed description", async () => {
    const { api, calls } = fakeApi("{}");
    await suggestAttributes(
      TRAY_DEFINITIONS,
      "Mat tacna, pišite na prodaja@firma.me",
      { api },
    );
    expect(calls).toHaveLength(1);
    const params = calls[0]!;
    expect(params.model).toBe("claude-opus-5-5");
    expect(params.output_config?.effort).toBe("low");
    expect(params.output_config?.format?.type).toBe("json_schema");
    expect(params.fallbacks).toBe("default");
    expect(params.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(params).not.toHaveProperty("thinking");
    expect(JSON.stringify(params.messages)).not.toContain("prodaja@firma.me");
  });

  it("answers the checked fields with usage and cost (cache reads charged as input)", async () => {
    const { api } = fakeApi(
      JSON.stringify({
        weight_kg: 1.2,
        finish: "matte",
        dishwasher: null,
        note: null,
      }),
    );
    expect(
      await suggestAttributes(TRAY_DEFINITIONS, "Mat tacna 1,2 kg", { api }),
    ).toEqual({
      ok: true,
      fields: [
        { key: "weight_kg", value: 1.2 },
        { key: "finish", value: "matte" },
      ],
      droppedCount: 0,
      // 1500 input × 4 µUSD + 1000 output × 20 µUSD
      usage: {
        model: "claude-opus-5-5",
        inputTokens: 1500,
        outputTokens: 1000,
        costMicroUsd: 26_000,
      },
    });
  });

  it("an answer with nothing in it is a valid, empty suggestion", async () => {
    const { api } = fakeApi(
      JSON.stringify({
        weight_kg: null,
        finish: null,
        dishwasher: null,
        note: null,
      }),
    );
    const outcome = await suggestAttributes(TRAY_DEFINITIONS, "Tacna", { api });
    expect(outcome).toMatchObject({ ok: true, fields: [], droppedCount: 0 });
  });

  it("charges an unknown fallback model the highest known price", async () => {
    const { api } = fakeApi("{}", "claude-some-future-model");
    const outcome = await suggestAttributes(TRAY_DEFINITIONS, "Tacna", { api });
    // 1500 × 5 + 1000 × 25 (Opus 5 / 4.8 prices are the highest in the table)
    expect(outcome.usage).toMatchObject({
      model: "claude-some-future-model",
      costMicroUsd: 32_500,
    });
  });

  it("a model without a price is never called", async () => {
    vi.stubEnv("ANTHROPIC_MODEL", "claude-unknown");
    const { api, calls } = fakeApi("{}");
    expect(await suggestAttributes(TRAY_DEFINITIONS, "Tacna", { api })).toEqual(
      {
        ok: false,
        failureCode: "MODEL_ERROR",
        usage: {
          model: null,
          inputTokens: 0,
          outputTokens: 0,
          costMicroUsd: 0,
        },
      },
    );
    expect(calls).toHaveLength(0);
  });
});
