import { describe, expect, it } from "vitest";
import type { AttributeCase } from "./cases";
import { scoreAttributeCase, summarise } from "./score";

const CASE: AttributeCase = {
  id: "t-1",
  kind: "typical",
  categoryPath: "bar.ice_makers",
  description: "not read by the score",
  expected: { power_w: null, output_kg_24h: 45, ice_shape: "cube" },
};

const outcomes = (
  fields: { key: string; value: string | number | boolean }[],
) =>
  Object.fromEntries(
    scoreAttributeCase(CASE, { ok: true, fields, droppedCount: 0 }).fields.map(
      (f) => [f.key, f.outcome],
    ),
  );

describe("scoreAttributeCase", () => {
  it("passes when every stated value is found and nothing is added", () => {
    const score = scoreAttributeCase(CASE, {
      ok: true,
      fields: [
        { key: "output_kg_24h", value: 45 },
        { key: "ice_shape", value: "cube" },
      ],
      droppedCount: 0,
    });
    expect(score.passed).toBe(true);
    expect(score.fields.map((f) => f.outcome)).toEqual([
      "correct",
      "correct",
      "correct",
    ]);
  });

  it("tells a missed, a wrong and an invented value apart", () => {
    expect(
      outcomes([
        { key: "power_w", value: 9999 },
        { key: "ice_shape", value: "flake" },
      ]),
    ).toEqual({
      power_w: "invented",
      output_kg_24h: "missed",
      ice_shape: "wrong",
    });
  });

  it("fails the case on one field that is not correct", () => {
    const score = scoreAttributeCase(CASE, {
      ok: true,
      fields: [{ key: "output_kg_24h", value: 45 }],
      droppedCount: 0,
    });
    expect(score.passed).toBe(false);
  });

  it("allows floating-point noise in a number, but not a near miss", () => {
    expect(
      outcomes([{ key: "output_kg_24h", value: 45.0000000001 }]).output_kg_24h,
    ).toBe("correct");
    expect(outcomes([{ key: "output_kg_24h", value: 44 }]).output_kg_24h).toBe(
      "wrong",
    );
    expect(
      outcomes([{ key: "output_kg_24h", value: 45.01 }]).output_kg_24h,
    ).toBe("wrong");
  });

  it("does not take a value of another type for the same one", () => {
    expect(
      outcomes([{ key: "output_kg_24h", value: "45" }]).output_kg_24h,
    ).toBe("wrong");
  });

  it("fails every field of a case whose call failed", () => {
    const score = scoreAttributeCase(CASE, {
      ok: false,
      failureCode: "TIMEOUT",
    });
    expect(score.passed).toBe(false);
    expect(score.failureCode).toBe("TIMEOUT");
    expect(score.fields.map((f) => f.outcome)).toEqual([
      "failed",
      "failed",
      "failed",
    ]);
  });

  it("keeps the number of dropped values", () => {
    const score = scoreAttributeCase(CASE, {
      ok: true,
      fields: [{ key: "output_kg_24h", value: 45 }],
      droppedCount: 2,
    });
    expect(score.droppedCount).toBe(2);
  });
});

describe("summarise", () => {
  it("adds cases, fields, failures and dropped values up", () => {
    const summary = summarise([
      // 3 of 3 correct
      scoreAttributeCase(CASE, {
        ok: true,
        fields: [
          { key: "output_kg_24h", value: 45 },
          { key: "ice_shape", value: "cube" },
        ],
        droppedCount: 0,
      }),
      // invented + correct + wrong, one value dropped
      scoreAttributeCase(CASE, {
        ok: true,
        fields: [
          { key: "power_w", value: 100 },
          { key: "output_kg_24h", value: 45 },
          { key: "ice_shape", value: "flake" },
        ],
        droppedCount: 1,
      }),
      // nothing came: correct + missed + missed
      scoreAttributeCase(CASE, { ok: true, fields: [], droppedCount: 0 }),
      scoreAttributeCase(CASE, { ok: false, failureCode: "INVALID_OUTPUT" }),
    ]);
    expect(summary).toEqual({
      cases: 4,
      casesPassed: 1,
      fields: 12,
      fieldsCorrect: 5,
      missed: 2,
      wrong: 1,
      invented: 1,
      fieldsFailed: 3,
      dropped: 1,
      failures: { INVALID_OUTPUT: 1 },
      fieldAccuracy: 5 / 12,
      // 5 values suggested, 3 of them right; 8 values expected (2 per case), 3 found
      precision: 3 / 5,
      recall: 3 / 8,
    });
  });

  it("answers null instead of dividing by zero", () => {
    expect(summarise([])).toMatchObject({
      cases: 0,
      fieldAccuracy: null,
      precision: null,
      recall: null,
    });
  });
});
