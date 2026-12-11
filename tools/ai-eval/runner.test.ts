/**
 * The evaluation runner with a FAKE API, injected the same way as in src/server/ai/client.test.ts — the real
 * prompt, call and output check run, only `beta.messages.create` is replaced. CI never calls the real API.
 */
import Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MessagesApi } from "@/server/ai/client";
import { ATTRIBUTE_CASES } from "./cases";
import { renderReport } from "./report";
import { EvalNotReady, assertReadyToRun, runAttributeEval } from "./runner";

type Reply = string | Error;

/** Answers the given texts in order (an Error is thrown instead); 1000 input + 200 output tokens per call. */
function fakeApi(replies: Reply[]) {
  let calls = 0;
  const api: MessagesApi = {
    create: () => {
      const reply = replies[calls];
      calls += 1;
      if (reply === undefined) throw new Error("unexpected call");
      if (reply instanceof Error) return Promise.reject(reply);
      return Promise.resolve({
        model: "claude-opus-5-5",
        stop_reason: "end_turn",
        content: [{ type: "text", text: reply }],
        usage: { input_tokens: 1000, output_tokens: 200 },
      } as unknown as Anthropic.Beta.Messages.BetaMessage);
    },
  };
  return { api, calls: () => calls };
}

/** 1000 × 400 + 200 × 2000 hundredths of a µUSD = 8000 µUSD per call at the claude-opus-5-5 price. */
const CALL_COST = 8000;
const NO_LIMIT = 1_000_000_000;
const perfect = ATTRIBUTE_CASES.map((c) => JSON.stringify(c.expected));

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_MODEL", "claude-opus-5-5");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("runAttributeEval", () => {
  it("scores a model that answers exactly the expected values at 100 %", async () => {
    const { api, calls } = fakeApi(perfect);
    const run = await runAttributeEval({ api, maxCostMicroUsd: NO_LIMIT });
    expect(calls()).toBe(15);
    expect(run.stoppedBy).toBeNull();
    expect(run.summary.casesPassed).toBe(15);
    expect(run.summary.fieldAccuracy).toBe(1);
    expect(run.summary.precision).toBe(1);
    expect(run.summary.recall).toBe(1);
    expect(run.models).toEqual(["claude-opus-5-5"]);
    expect(run.inputTokens).toBe(15_000);
    expect(run.outputTokens).toBe(3000);
    expect(run.costMicroUsd).toBe(15 * CALL_COST);
  });

  it("counts wrong, dropped and failed answers through the real output check", async () => {
    const [first, second, third, fourth] = ATTRIBUTE_CASES;
    const { api } = fakeApi([
      // s3-01: a wrong number
      JSON.stringify({ ...first!.expected, capacity_l: 300 }),
      // s3-02: an enum value that is not an option → dropped by checkSuggestion, so the field is missed
      JSON.stringify({ ...second!.expected, plate_type: "square" }),
      "this is not JSON",
      new Anthropic.APIConnectionTimeoutError(),
    ]);
    const run = await runAttributeEval({
      api,
      cases: [first!, second!, third!, fourth!],
      maxCostMicroUsd: NO_LIMIT,
    });
    expect(run.results.map((r) => r.passed)).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(run.summary).toMatchObject({
      wrong: 1,
      missed: 1,
      dropped: 1,
      failures: { INVALID_OUTPUT: 1, TIMEOUT: 1 },
    });
    // The timeout cost nothing; the three answered calls did.
    expect(run.costMicroUsd).toBe(3 * CALL_COST);
  });

  it("stops at --max-cases", async () => {
    const { api, calls } = fakeApi(perfect);
    const run = await runAttributeEval({
      api,
      maxCases: 3,
      maxCostMicroUsd: NO_LIMIT,
    });
    expect(calls()).toBe(3);
    expect(run.stoppedBy).toBe("max_cases");
    expect(run.setSize).toBe(15);
  });

  it("stops before the next call once the cost limit is reached", async () => {
    const { api, calls } = fakeApi(perfect);
    const run = await runAttributeEval({
      api,
      maxCostMicroUsd: 2 * CALL_COST,
    });
    expect(calls()).toBe(2);
    expect(run.stoppedBy).toBe("max_cost");
    expect(run.costMicroUsd).toBe(2 * CALL_COST);
  });

  it("measures the latency of each call", async () => {
    const { api } = fakeApi(perfect);
    // The clock is read before and after each call: 0→100, 100→400, 400→600.
    const ticks = [0, 100, 100, 400, 400, 600];
    const run = await runAttributeEval({
      api,
      maxCases: 3,
      maxCostMicroUsd: NO_LIMIT,
      now: () => ticks.shift()!,
    });
    expect(run.latencyMs).toEqual({ median: 200, max: 300 });
  });
});

describe("the pause between calls (--delay-ms)", () => {
  /** A sleep that only records what it was asked for, and how many calls had been made by then. */
  function fakeSleep(calls: () => number) {
    const waits: { ms: number; callsBefore: number }[] = [];
    const sleep = (ms: number) => {
      waits.push({ ms, callsBefore: calls() });
      return Promise.resolve();
    };
    return { sleep, waits };
  }
  const three = ATTRIBUTE_CASES.slice(0, 3);

  it("waits between the calls, never before the first or after the last", async () => {
    const { api, calls } = fakeApi(perfect);
    const { sleep, waits } = fakeSleep(calls);
    await runAttributeEval({
      api,
      cases: three,
      maxCostMicroUsd: NO_LIMIT,
      delayMs: 10_000,
      sleep,
    });
    expect(calls()).toBe(3);
    expect(waits).toEqual([
      { ms: 10_000, callsBefore: 1 },
      { ms: 10_000, callsBefore: 2 },
    ]);
  });

  it.each([
    ["by default", undefined],
    ["with 0", 0],
  ])("does not wait at all %s", async (_name, delayMs) => {
    const { api, calls } = fakeApi(perfect);
    const { sleep, waits } = fakeSleep(calls);
    await runAttributeEval({
      api,
      cases: three,
      maxCostMicroUsd: NO_LIMIT,
      delayMs,
      sleep,
    });
    expect(calls()).toBe(3);
    expect(waits).toEqual([]);
  });

  it("does not wait before stopping at a limit", async () => {
    const { api, calls } = fakeApi(perfect);
    const { sleep, waits } = fakeSleep(calls);
    const run = await runAttributeEval({
      api,
      maxCases: 2,
      maxCostMicroUsd: NO_LIMIT,
      delayMs: 10_000,
      sleep,
    });
    expect(run.stoppedBy).toBe("max_cases");
    expect(waits).toHaveLength(1);
  });

  it("keeps the pause out of a call's latency", async () => {
    const { api } = fakeApi(perfect);
    let clock = 0;
    const run = await runAttributeEval({
      api,
      cases: three,
      maxCostMicroUsd: NO_LIMIT,
      delayMs: 10_000,
      sleep: (ms) => {
        clock += ms;
        return Promise.resolve();
      },
      // Every reading of the clock is 5 ms after the one before: each call "takes" 5 ms.
      now: () => (clock += 5),
    });
    expect(run.results.map((r) => r.latencyMs)).toEqual([5, 5, 5]);
  });
});

describe("renderReport", () => {
  it("shows the numbers and no description", async () => {
    const { api } = fakeApi([
      JSON.stringify({ ...ATTRIBUTE_CASES[0]!.expected, doors: 3 }),
      ...perfect.slice(1),
    ]);
    const run = await runAttributeEval({ api, maxCostMicroUsd: NO_LIMIT });
    const report = renderReport(run, {
      date: "2026-12-10",
      configuredModel: "claude-opus-5-5",
    });
    expect(report).toContain(
      "| Cases passed (every field correct) | 14 / 15 |",
    );
    expect(report).toContain("`doors` wrong: expected 2, got 3");
    expect(report).toContain("12.00 US cents, 0.80 per call");
    for (const c of ATTRIBUTE_CASES) {
      expect(report).not.toContain(c.description);
    }
  });
});

describe("assertReadyToRun", () => {
  it("refuses without an API key (neither Anthropic nor Groq)", () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("GROQ_API_KEY", "");
    expect(() => assertReadyToRun()).toThrow(EvalNotReady);
  });

  it("without an Anthropic key: the Groq model (ADR 018), refused when it is not set", () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    vi.stubEnv("GROQ_API_KEY", "test-key");
    vi.stubEnv("GROQ_MODEL", "openai/gpt-oss-120b");
    expect(assertReadyToRun()).toBe("openai/gpt-oss-120b");
    vi.stubEnv("GROQ_MODEL", "");
    expect(() => assertReadyToRun()).toThrow(EvalNotReady);
  });

  it("refuses a model without a price", () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    vi.stubEnv("ANTHROPIC_MODEL", "claude-unknown-1");
    expect(() => assertReadyToRun()).toThrow(/no price/);
  });

  it("answers the model when both are set", () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    expect(assertReadyToRun()).toBe("claude-opus-5-5");
  });
});
