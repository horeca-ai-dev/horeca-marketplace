/**
 * The evaluation run as Markdown (D17-A2) — printed by the CLI and, with `--write`, saved as docs/ai-evaluation.md.
 *
 * What may appear: case ids and kinds, attribute keys, expected values (ours, from cases.ts) and the model's values
 * AFTER the output check (a number, a boolean or one of the category's enum options — never free text), counts,
 * tokens, cost, latency, model names. What never appears: the API key, a description, the model's raw answer.
 */
import type { CaseResult, EvalRun } from "./runner";

const percent = (value: number | null) =>
  value === null ? "—" : `${(value * 100).toFixed(1)} %`;

/** µUSD → US cents with two decimals (display only; the sums are integers of µUSD). */
const cents = (microUsd: number) => (microUsd / 10_000).toFixed(2);

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

function details(result: CaseResult): string {
  if (result.failureCode) return `call failed: ${result.failureCode}`;
  const wrong = result.fields
    .filter((f) => f.outcome !== "correct")
    .map(
      (f) =>
        `\`${f.key}\` ${f.outcome}: expected ${JSON.stringify(f.expected)}, got ${JSON.stringify(f.got)}`,
    );
  if (result.droppedCount > 0) wrong.push(`${result.droppedCount} dropped`);
  return wrong.join("; ");
}

export function renderReport(
  run: EvalRun,
  meta: { date: string; configuredModel: string },
): string {
  const s = run.summary;
  const failures = Object.entries(s.failures)
    .map(([code, n]) => `${code} × ${n}`)
    .join(", ");
  const calls = run.results.length;
  const lines = [
    "# AI evaluation — attribute suggestions (S3)",
    "",
    "Written by `pnpm ai:eval --write` (D17-A2; set and scoring: `tools/ai-eval/`). One call per case, so the numbers",
    "move a little from run to run. Natural-language search (S4) is not evaluated yet.",
    "",
    `- **Date:** ${meta.date}`,
    `- **Model (\`ANTHROPIC_MODEL\`, or \`GROQ_MODEL\` without an Anthropic key):** ${meta.configuredModel}` +
      (run.models.some((m) => m !== meta.configuredModel)
        ? ` — answered by: ${run.models.join(", ")}`
        : ""),
    `- **Cases run:** ${calls} of ${run.setSize}` +
      (run.stoppedBy ? ` (stopped by ${run.stoppedBy} — a partial run)` : ""),
    "",
    "| Measure | Result |",
    "|---|---|",
    `| Cases passed (every field correct) | ${s.casesPassed} / ${s.cases} |`,
    `| Field accuracy | ${percent(s.fieldAccuracy)} (${s.fieldsCorrect} / ${s.fields}) |`,
    `| Precision (suggested values that are right) | ${percent(s.precision)} |`,
    `| Recall (stated values that were found) | ${percent(s.recall)} |`,
    `| Missed · wrong · invented fields | ${s.missed} · ${s.wrong} · ${s.invented} |`,
    `| Failed calls | ${failures || "0"} |`,
    `| Values dropped by the output check | ${s.dropped} |`,
    `| Latency per call | ${run.latencyMs ? `median ${seconds(run.latencyMs.median)}, max ${seconds(run.latencyMs.max)}` : "—"} |`,
    `| Tokens (input · output) | ${run.inputTokens} · ${run.outputTokens} |`,
    `| Cost (list prices in \`src/server/ai/pricing.ts\`) | ${cents(run.costMicroUsd)} US cents` +
      (calls > 0 ? `, ${cents(run.costMicroUsd / calls)} per call |` : " |"),
    "",
    "| Case | Kind | Result | Details |",
    "|---|---|---|---|",
    ...run.results.map(
      (r) =>
        `| ${r.id} | ${r.kind} | ${r.passed ? "pass" : "FAIL"} | ${details(r)} |`,
    ),
    "",
  ];
  return lines.join("\n");
}
