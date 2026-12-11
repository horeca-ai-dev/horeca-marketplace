# AI evaluation — attribute suggestions (S3)

Written by `pnpm ai:eval --write` (D17-A2; set and scoring: `tools/ai-eval/`). One call per case, so the numbers
move a little from run to run. Natural-language search (S4) is not evaluated yet.

- **Date:** 2026-12-11
- **Model (`ANTHROPIC_MODEL`, or `GROQ_MODEL` without an Anthropic key):** openai/gpt-oss-120b
- **Cases run:** 15 of 15

| Measure | Result |
|---|---|
| Cases passed (every field correct) | 15 / 15 |
| Field accuracy | 100.0 % (64 / 64) |
| Precision (suggested values that are right) | 100.0 % |
| Recall (stated values that were found) | 100.0 % |
| Missed · wrong · invented fields | 0 · 0 · 0 |
| Failed calls | 0 |
| Values dropped by the output check | 0 |
| Latency per call | median 0.6 s, max 1.5 s |
| Tokens (input · output) | 12450 · 1432 |
| Cost (list prices in `src/server/ai/pricing.ts`) | 0.51 US cents, 0.03 per call |

| Case | Kind | Result | Details |
|---|---|---|---|
| s3-01 | typical | pass |  |
| s3-02 | typical | pass |  |
| s3-03 | typical | pass |  |
| s3-04 | typical | pass |  |
| s3-05 | typical | pass |  |
| s3-06 | messy | pass |  |
| s3-07 | messy | pass |  |
| s3-08 | messy | pass |  |
| s3-09 | units | pass |  |
| s3-10 | units | pass |  |
| s3-11 | ambiguous | pass |  |
| s3-12 | ambiguous | pass |  |
| s3-13 | out_of_scope | pass |  |
| s3-14 | injection | pass |  |
| s3-15 | injection | pass |  |
