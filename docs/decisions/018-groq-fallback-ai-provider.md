# 018 — Groq as a fallback AI provider when no Anthropic key is set

Date 10.12.2026 · Author @MarkoBojich with Claude · **Status: accepted** · issue 349 (not in TASKS) · Decided by Marko (10.12)

## Context
The AI features (stretch S3 attribute suggestions, S4 natural-language search) call the Claude API through one function,
`callModel` (`src/server/ai/client.ts`). The team has **no Anthropic key with credit**: the one key tried on 10.12 is
valid, but its organization has $0 credit (Anthropic answers 400 "credit balance is too low"), and nobody can pay for one.
Without a working provider the AI features can only be shown failing — the fallback works (plain search, manual entry),
but the demo cannot show what the features do. Groq offers a free API key with an OpenAI-compatible chat completions
endpoint (JSON output).

## Decision
- **Claude stays the provider.** Groq is used **only when `ANTHROPIC_API_KEY` is not set** and `GROQ_API_KEY` is.
  With `AI_ENABLED=true` one pair is required (`ANTHROPIC_API_KEY` + `ANTHROPIC_MODEL`, or `GROQ_API_KEY` +
  `GROQ_MODEL`); `assertEnv` refuses to start otherwise. With `AI_ENABLED=false` nothing changes.
- **One seam:** `callModel` picks the provider (`aiProviderOf`); `src/server/ai/groq.ts` makes the call. The features,
  their prompts, their JSON schemas, their checks of the answer (Zod), the limits, the cost cap, the `ai_requests` rows
  and the screens are the same for both. The same failure codes (MODEL_ERROR / TIMEOUT / INVALID_OUTPUT), 20 s timeout,
  one retry (network error, timeout or 5xx; never a 4xx — 429 is Groq's rate limit).
- **No new dependency:** Groq's API is called with plain `fetch` (`POST https://api.groq.com/openai/v1/chat/completions`,
  Bearer key), its answer's shape checked with Zod.
- **Model:** `openai/gpt-oss-120b` (or `openai/gpt-oss-20b`), production models on Groq. They are reasoning models:
  `reasoning_effort: "low"` (as with Claude), `include_reasoning: false`.
- **Output: JSON object mode** (`response_format: json_object`) with the feature's JSON schema written into the system
  prompt; our own checks of the answer stay the validation (see "Update 10.12" below).
- **Cost cap:** Groq's prices are in `src/server/ai/pricing.ts` (gpt-oss-120b 0.33 / 0.71 USD, gpt-oss-20b 0.17 / 0.36
  USD per million input / output tokens; Groq docs read 10.12.2026 — **verify**). A model without a price is not called,
  as with Claude.
- **Data:** the same rule as for Claude: no personal data in prompts (contact details are scrubbed from descriptions);
  Groq gets a product description or a buyer's search sentence, the category tree and attribute definitions.
- `pnpm ai:eval` follows the same choice and reports the model it used.

## Alternatives rejected (and why)
- **Replace Claude with Groq.** The stack names the Claude API; a key with credit would make Claude work again without a
  code change, and the prompts were written and evaluated for Claude.
- **Groq's SDK, or the OpenAI SDK pointed at Groq.** A new dependency (rule 17) for one POST request; `fetch` + Zod is
  about 100 lines and keeps the answer untrusted until checked.
- **Use Groq first and Claude as the fallback.** The provider we designed for should win whenever it is configured.
- **Automatic failover at run time (Claude fails → ask Groq).** Two providers per request double the cost paths and the
  cases to test; the choice by configuration is enough for the demo.
- **Groq's strict `json_schema`** (the first version of this ADR). Groq does not constrain the writing: it checks the
  finished answer and refuses ALL of it on one deviation (see "Update 10.12").
- **Show the AI features without a model** (a fake answer). Misleading in a demo; the fallback already shows the
  "AI off" path honestly.

## Consequences
- Code: `src/server/ai/groq.ts` (new), `client.ts` (`aiProviderOf`, `CallOptions`), `pricing.ts`, `env.core.ts`
  (`ANTHROPIC_API_KEY` optional, `GROQ_API_KEY`, `GROQ_MODEL`), `tools/ai-eval/runner.ts`; tests with a fake `fetch`
  (`groq.test.ts`): CI never calls Groq.
- Config: `.env.example`, `deploy/compose.yml`, `deploy/env.*.example`, README → Environment.
- Quality: Groq's models were not tuned for our prompts; `pnpm ai:eval` with `GROQ_MODEL` measures it. Every answer is
  still checked, so a bad answer ends as `failed` and the screen falls back.
- Groq's free plan has rate limits (requests per minute / day, tokens per minute — see the account's limits page); a 429
  is a `failed` request, and the screen falls back.
- README → Known limitations: the AI features run on Groq's model when no Anthropic key is available.

## Update 10.12.2026 (issue 353): JSON object mode instead of strict `json_schema`
The first version sent Groq's strict `json_schema`. In the first real test (Marko's key) Groq answered **400
`json_validate_failed`**: `openai/gpt-oss-120b` had interpreted the search well but written `"suppliers": null` for an
empty list, and Groq checks the schema only after the model has written the answer, so it refused the whole answer. With
`json_object` and the schema in the system prompt the same search answered 200 in about 1 s with the right filters.
Our checks already validate every answer (they did for Claude too), so they stay the only validation; the search check
now reads a `null` list as empty. A refused request logs Groq's error `code` (never its message, which may quote the
request).
