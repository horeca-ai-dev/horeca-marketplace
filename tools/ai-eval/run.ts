/**
 * `pnpm ai:eval [--max-cases N] [--max-cents N] [--write]` (D17-A2) — runs the attribute evaluation set against the
 * REAL Claude API and prints the report. It costs money: run it by hand, with the key in your git-ignored `.env`
 * and the same `ANTHROPIC_MODEL` as production. Never run in CI.
 *
 *   --max-cases N   stop after N cases (default: the whole set)
 *   --max-cents N   stop before the next call once N US cents are spent (default 100)
 *   --write         also save the report as docs/ai-evaluation.md (only a run of the whole set)
 *
 * Without `ANTHROPIC_API_KEY` / `ANTHROPIC_MODEL` (or, as the fallback of ADR 018, `GROQ_API_KEY` / `GROQ_MODEL`) it
 * refuses before calling anything. `AI_ENABLED` does not matter
 * here, and no database is used.
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { capMicroUsd } from "@/server/ai/pricing";
import { renderReport } from "./report";
import { EvalNotReady, assertReadyToRun, runAttributeEval } from "./runner";

const REPORT_PATH = "docs/ai-evaluation.md";
const DEFAULT_MAX_CENTS = 100;

function positiveInt(name: string, value: string | undefined) {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1) {
    throw new EvalNotReady(`--${name} must be a whole number above 0.`);
  }
  return n;
}

async function main() {
  const { values } = parseArgs({
    options: {
      "max-cases": { type: "string" },
      "max-cents": { type: "string" },
      write: { type: "boolean", default: false },
    },
  });
  const maxCases = positiveInt("max-cases", values["max-cases"]);
  const maxCents =
    positiveInt("max-cents", values["max-cents"]) ?? DEFAULT_MAX_CENTS;
  const configuredModel = assertReadyToRun();

  console.log(
    `Calling ${configuredModel} — at most ${maxCases ?? "all"} cases, stopping at ${maxCents} US cents…`,
  );
  const run = await runAttributeEval({
    maxCases,
    maxCostMicroUsd: capMicroUsd(maxCents),
  });
  const report = renderReport(run, {
    date: new Date().toISOString().slice(0, 10),
    configuredModel,
  });
  console.log(`\n${report}`);

  if (!values.write) return;
  if (run.stoppedBy) {
    console.error(
      `Not written: the run stopped early (${run.stoppedBy}). ${REPORT_PATH} holds only runs of the whole set.`,
    );
    process.exitCode = 1;
    return;
  }
  writeFileSync(resolve(REPORT_PATH), report);
  console.log(`wrote ${REPORT_PATH}`);
}

main().catch((err: unknown) => {
  // An expected refusal is one line; anything else keeps its stack (it never holds the key).
  console.error(err instanceof EvalNotReady ? err.message : err);
  process.exitCode = 1;
});
