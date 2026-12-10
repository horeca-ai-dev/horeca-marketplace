/**
 * Scores one answer of the attribute suggestion against its evaluation case, and adds the cases up (D17-A2). Pure.
 *
 * Per field (case × attribute of the category):
 *   expected a value, got the same value → correct
 *   expected a value, got nothing        → missed
 *   expected a value, got another value  → wrong
 *   expected nothing, got nothing        → correct (the model did not guess)
 *   expected nothing, got a value        → invented
 * Enum and boolean values must be equal. Numbers too: the tolerance below only absorbs floating-point noise (1.5 vs
 * 1.5000000001) — 84 instead of 85 is a wrong filter value, not a near miss.
 *
 * A failed call (MODEL_ERROR, TIMEOUT, INVALID_OUTPUT) fails the case and ALL its fields (`failed`): the supplier got
 * no suggestion at all. A case passes only when every field is correct.
 *
 * `dropped` are values the model gave that our output check refused (off the options, out of range, unknown key).
 * They never reach the form, so the field itself is scored as if nothing came; the count is reported on its own.
 */
import type { AiFailureCode } from "@/lib/schemas/ai-suggestion";
import type { AttributeCase, AttributeCaseKind, ExpectedValue } from "./cases";

const NUMBER_TOLERANCE = 1e-6;

export type FieldOutcome =
  "correct" | "missed" | "wrong" | "invented" | "failed";

export type FieldScore = {
  key: string;
  expected: ExpectedValue;
  /** What the checked answer holds for the key; `null` = nothing. */
  got: ExpectedValue;
  outcome: FieldOutcome;
};

export type CaseScore = {
  id: string;
  kind: AttributeCaseKind;
  passed: boolean;
  failureCode: AiFailureCode | null;
  fields: FieldScore[];
  droppedCount: number;
};

/** The part of the client's `SuggestionOutcome` the score needs. */
export type ScoredAnswer =
  | {
      ok: true;
      fields: readonly { key: string; value: string | number | boolean }[];
      droppedCount: number;
    }
  | { ok: false; failureCode: AiFailureCode };

function sameValue(expected: ExpectedValue, got: ExpectedValue): boolean {
  if (typeof expected === "number" && typeof got === "number") {
    return Math.abs(expected - got) <= NUMBER_TOLERANCE;
  }
  return expected === got;
}

function outcomeOf(expected: ExpectedValue, got: ExpectedValue): FieldOutcome {
  if (expected === null) return got === null ? "correct" : "invented";
  if (got === null) return "missed";
  return sameValue(expected, got) ? "correct" : "wrong";
}

export function scoreAttributeCase(
  evalCase: AttributeCase,
  answer: ScoredAnswer,
): CaseScore {
  const base = { id: evalCase.id, kind: evalCase.kind };
  if (!answer.ok) {
    return {
      ...base,
      passed: false,
      failureCode: answer.failureCode,
      fields: Object.entries(evalCase.expected).map(([key, expected]) => ({
        key,
        expected,
        got: null,
        outcome: "failed",
      })),
      droppedCount: 0,
    };
  }
  const given = new Map(answer.fields.map((f) => [f.key, f.value]));
  const fields = Object.entries(evalCase.expected).map(([key, expected]) => {
    const got = given.get(key) ?? null;
    return { key, expected, got, outcome: outcomeOf(expected, got) };
  });
  return {
    ...base,
    passed: fields.every((f) => f.outcome === "correct"),
    failureCode: null,
    fields,
    droppedCount: answer.droppedCount,
  };
}

export type Summary = {
  cases: number;
  casesPassed: number;
  fields: number;
  fieldsCorrect: number;
  missed: number;
  wrong: number;
  invented: number;
  /** Fields of cases whose call failed. */
  fieldsFailed: number;
  dropped: number;
  failures: Partial<Record<AiFailureCode, number>>;
  /** Correct fields / all fields. `null` when nothing was scored. */
  fieldAccuracy: number | null;
  /** Of the values the model suggested, the share that is right. `null` when it suggested none. */
  precision: number | null;
  /** Of the values the descriptions state, the share the model found. `null` when none was expected. */
  recall: number | null;
};

const ratio = (part: number, whole: number) =>
  whole === 0 ? null : part / whole;

export function summarise(scores: readonly CaseScore[]): Summary {
  const fields = scores.flatMap((s) => s.fields);
  const count = (outcome: FieldOutcome) =>
    fields.filter((f) => f.outcome === outcome).length;
  const suggested = fields.filter((f) => f.got !== null);
  const expectedValues = fields.filter((f) => f.expected !== null);
  const rightValues = suggested.filter((f) => f.outcome === "correct").length;

  const failures: Summary["failures"] = {};
  for (const s of scores) {
    if (s.failureCode) {
      failures[s.failureCode] = (failures[s.failureCode] ?? 0) + 1;
    }
  }
  return {
    cases: scores.length,
    casesPassed: scores.filter((s) => s.passed).length,
    fields: fields.length,
    fieldsCorrect: count("correct"),
    missed: count("missed"),
    wrong: count("wrong"),
    invented: count("invented"),
    fieldsFailed: count("failed"),
    dropped: scores.reduce((sum, s) => sum + s.droppedCount, 0),
    failures,
    fieldAccuracy: ratio(count("correct"), fields.length),
    precision: ratio(rightValues, suggested.length),
    recall: ratio(rightValues, expectedValues.length),
  };
}
