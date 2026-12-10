import { describe, expect, it } from "vitest";
import messages from "../../../messages/sr-Latn-ME.json";
import type { HandledFailure } from "@/lib/actions/classify";
import type { AttributeDefinition } from "@/server/domain/attributes";
import {
  canRequestSuggestion,
  decide,
  decisionsFor,
  holdsSuggestedValue,
  NO_DECISIONS,
  readSuggestionParam,
  rowState,
  suggestionHref,
  suggestionRequestFailure,
  suggestionRows,
} from "./attribute-suggestion";

const REQUEST = "11111111-1111-4111-8111-111111111111";
const OTHER_REQUEST = "22222222-2222-4222-8222-222222222222";
const CATEGORY = "33333333-3333-4333-8333-333333333333";

const def = (
  over: Partial<AttributeDefinition> &
    Pick<AttributeDefinition, "key" | "type">,
): AttributeDefinition => ({
  label: over.key,
  unit: null,
  required: false,
  options: null,
  minValue: null,
  maxValue: null,
  isActive: true,
  ...over,
});

const DEFINITIONS: AttributeDefinition[] = [
  def({ key: "capacity_l", label: "Zapremina", type: "number", unit: "l" }),
  def({
    key: "material",
    label: "Materijal",
    type: "enum",
    options: [
      { value: "stainless_steel", label: "Nerđajući čelik" },
      { value: "plastic", label: "Plastika" },
    ],
  }),
  def({ key: "dishwasher", label: "Mašina za suđe", type: "boolean" }),
  def({ key: "note", label: "Napomena", type: "text" }),
  def({ key: "old_flag", label: "Staro", type: "boolean", isActive: false }),
];

describe("the ai parameter in the URL", () => {
  it("reads a uuid and nothing else", () => {
    expect(readSuggestionParam(REQUEST)).toBe(REQUEST);
    expect(readSuggestionParam(undefined)).toBeUndefined();
    expect(readSuggestionParam("abc")).toBeUndefined();
    expect(readSuggestionParam([REQUEST, REQUEST])).toBeUndefined();
  });

  it("sets the id and keeps the chosen category", () => {
    expect(suggestionHref("/p", `category=${CATEGORY}`, REQUEST)).toBe(
      `/p?category=${CATEGORY}&ai=${REQUEST}`,
    );
  });

  it("replaces an older id instead of adding a second one", () => {
    expect(suggestionHref("/p", `ai=${OTHER_REQUEST}`, REQUEST)).toBe(
      `/p?ai=${REQUEST}`,
    );
  });

  it("removes the id and leaves a bare path when nothing else is there", () => {
    expect(suggestionHref("/p", `ai=${REQUEST}`, null)).toBe("/p");
    expect(
      suggestionHref("/p", `category=${CATEGORY}&ai=${REQUEST}`, null),
    ).toBe(`/p?category=${CATEGORY}`);
  });
});

describe("canRequestSuggestion", () => {
  const ready = {
    categoryReady: true,
    attributeCount: 3,
    description: "x".repeat(20),
  };

  it("allows a chosen category with attributes and 20 characters", () => {
    expect(canRequestSuggestion(ready)).toBe("ok");
    expect(
      canRequestSuggestion({ ...ready, description: "x".repeat(5000) }),
    ).toBe("ok");
  });

  it("asks for the category first", () => {
    expect(
      canRequestSuggestion({ ...ready, categoryReady: false, description: "" }),
    ).toBe("category");
  });

  it("has nothing to suggest for a category without attributes", () => {
    expect(canRequestSuggestion({ ...ready, attributeCount: 0 })).toBe(
      "noAttributes",
    );
  });

  it("counts the description without the spaces around it", () => {
    expect(
      canRequestSuggestion({ ...ready, description: ` ${"x".repeat(19)}  ` }),
    ).toBe("description");
    expect(
      canRequestSuggestion({ ...ready, description: "x".repeat(5001) }),
    ).toBe("description");
  });
});

describe("suggestionRequestFailure", () => {
  const key = (failure: HandledFailure) =>
    suggestionRequestFailure(failure).key;
  const conflict = (reason: string | undefined): HandledFailure =>
    ({ code: "CONFLICT", reason }) as HandledFailure;

  it("uses the reason's own text for the limits and a suspended supplier", () => {
    expect(key(conflict("AI_RATE_LIMITED"))).toBe(
      "errors.conflict.reason.AI_RATE_LIMITED",
    );
    expect(key(conflict("AI_DAILY_CAP_REACHED"))).toBe(
      "errors.conflict.reason.AI_DAILY_CAP_REACHED",
    );
    expect(key(conflict("SUPPLIER_SUSPENDED"))).toBe(
      "errors.conflict.reason.SUPPLIER_SUSPENDED",
    );
  });

  it("only AI_DISABLED takes the button away", () => {
    expect(suggestionRequestFailure(conflict("AI_DISABLED"))).toEqual({
      key: "errors.conflict.reason.AI_DISABLED",
      aiOff: true,
    });
    expect(suggestionRequestFailure(conflict("AI_RATE_LIMITED")).aiOff).toBe(
      false,
    );
  });

  it("tells a rejected category from a rejected description", () => {
    const validation = (field: string): HandledFailure => ({
      code: "VALIDATION",
      source: "domain",
      fieldErrors: { [field]: ["x"] },
    });
    expect(key(validation("categoryId"))).toBe(
      "products.form.errors.categoryId.unavailable",
    );
    expect(key(validation("description"))).toBe(
      "products.form.ai.errors.description",
    );
  });

  it("is generic for everything else", () => {
    for (const failure of [
      conflict(undefined),
      conflict("SKU_TAKEN"),
      { code: "NETWORK" },
      { code: "INTERNAL" },
      { code: "NOT_FOUND" },
      { code: "FORBIDDEN" },
    ] as HandledFailure[]) {
      expect(key(failure)).toBe("products.form.ai.errors.generic");
    }
  });

  it("every key it can answer with exists in the catalogue", () => {
    const text = (path: string) =>
      path
        .split(".")
        .reduce<unknown>(
          (node, part) => (node as Record<string, unknown> | undefined)?.[part],
          messages,
        );
    for (const failure of [
      conflict("AI_DISABLED"),
      conflict("AI_RATE_LIMITED"),
      conflict("AI_DAILY_CAP_REACHED"),
      conflict("SUPPLIER_SUSPENDED"),
      conflict(undefined),
      { code: "VALIDATION", source: "schema", fieldErrors: {} },
      { code: "VALIDATION", source: "domain", fieldErrors: { categoryId: [] } },
    ] as HandledFailure[]) {
      expect(typeof text(key(failure))).toBe("string");
    }
  });
});

describe("suggestionRows", () => {
  it("maps every type to the form's own value and a text to show", () => {
    const rows = suggestionRows(DEFINITIONS, [
      { key: "capacity_l", value: 12.5 },
      { key: "material", value: "plastic" },
      { key: "dishwasher", value: false },
      { key: "note", value: "  za profesionalnu upotrebu " },
    ]);
    expect(rows).toEqual([
      {
        key: "capacity_l",
        label: "Zapremina",
        type: "number",
        formValue: "12,5",
        display: "12,5 l",
      },
      {
        key: "material",
        label: "Materijal",
        type: "enum",
        formValue: "plastic",
        display: "Plastika",
      },
      {
        key: "dishwasher",
        label: "Mašina za suđe",
        type: "boolean",
        formValue: false,
        display: false,
      },
      {
        key: "note",
        label: "Napomena",
        type: "text",
        formValue: "za profesionalnu upotrebu",
        display: "za profesionalnu upotrebu",
      },
    ]);
  });

  it("follows the order of the definitions, not of the suggestion", () => {
    const rows = suggestionRows(DEFINITIONS, [
      { key: "note", value: "a" },
      { key: "capacity_l", value: 300 },
    ]);
    expect(rows.map((row) => row.key)).toEqual(["capacity_l", "note"]);
  });

  it("leaves out what the category on screen cannot take", () => {
    const rows = suggestionRows(DEFINITIONS, [
      { key: "unknown_key", value: "x" },
      { key: "old_flag", value: true }, // switched off
      { key: "capacity_l", value: "300" }, // text for a number
      { key: "material", value: "wood" }, // not an option
      { key: "dishwasher", value: "da" }, // text for a boolean
      { key: "note", value: "x".repeat(201) }, // too long
    ]);
    expect(rows).toEqual([]);
  });

  it("is empty for an empty suggestion", () => {
    expect(suggestionRows(DEFINITIONS, [])).toEqual([]);
  });
});

describe("holdsSuggestedValue and rowState", () => {
  const [capacity, material, dishwasher] = suggestionRows(DEFINITIONS, [
    { key: "capacity_l", value: 300 },
    { key: "material", value: "plastic" },
    { key: "dishwasher", value: true },
  ]) as [
    ReturnType<typeof suggestionRows>[number],
    ReturnType<typeof suggestionRows>[number],
    ReturnType<typeof suggestionRows>[number],
  ];

  it("compares numbers as numbers", () => {
    expect(holdsSuggestedValue(capacity, "300")).toBe(true);
    expect(holdsSuggestedValue(capacity, " 300,0 ")).toBe(true);
    expect(holdsSuggestedValue(capacity, "301")).toBe(false);
    expect(holdsSuggestedValue(capacity, "")).toBe(false);
    expect(holdsSuggestedValue(capacity, undefined)).toBe(false);
  });

  it("compares choices, text and checkboxes exactly", () => {
    expect(holdsSuggestedValue(material, "plastic")).toBe(true);
    expect(holdsSuggestedValue(material, "")).toBe(false);
    expect(holdsSuggestedValue(dishwasher, true)).toBe(true);
    expect(holdsSuggestedValue(dishwasher, false)).toBe(false);
  });

  it("a decision wins over what the field holds", () => {
    expect(rowState(capacity, undefined, "")).toBe("open");
    expect(rowState(capacity, undefined, "300")).toBe("same");
    // After accepting, the field holds the value — the row must still offer the way back.
    expect(
      rowState(capacity, { status: "accepted", previous: "" }, "300"),
    ).toBe("accepted");
    expect(rowState(capacity, { status: "rejected" }, "300")).toBe("rejected");
  });
});

describe("decisions", () => {
  it("accepting remembers what the field held", () => {
    const state = decide(NO_DECISIONS, REQUEST, {
      type: "accept",
      key: "capacity_l",
      previous: "250",
    });
    expect(decisionsFor(state, REQUEST)).toEqual({
      capacity_l: { status: "accepted", previous: "250" },
    });
  });

  it("rejecting and reopening touch only their own row", () => {
    let state = decide(NO_DECISIONS, REQUEST, {
      type: "accept",
      key: "capacity_l",
      previous: "",
    });
    state = decide(state, REQUEST, { type: "reject", key: "material" });
    expect(decisionsFor(state, REQUEST)).toEqual({
      capacity_l: { status: "accepted", previous: "" },
      material: { status: "rejected" },
    });
    state = decide(state, REQUEST, { type: "reopen", key: "capacity_l" });
    expect(decisionsFor(state, REQUEST)).toEqual({
      material: { status: "rejected" },
    });
  });

  it("a new suggestion starts without decisions", () => {
    const old = decide(NO_DECISIONS, REQUEST, {
      type: "reject",
      key: "material",
    });
    expect(decisionsFor(old, OTHER_REQUEST)).toEqual({});
    const next = decide(old, OTHER_REQUEST, { type: "reject", key: "note" });
    expect(next).toEqual({
      requestId: OTHER_REQUEST,
      byKey: { note: { status: "rejected" } },
    });
  });

  it("does not change the state it was given", () => {
    const before = decide(NO_DECISIONS, REQUEST, {
      type: "reject",
      key: "material",
    });
    const copy = structuredClone(before);
    decide(before, REQUEST, { type: "reopen", key: "material" });
    expect(before).toEqual(copy);
  });
});
