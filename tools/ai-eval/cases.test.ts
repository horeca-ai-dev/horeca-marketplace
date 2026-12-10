import { describe, expect, it } from "vitest";
import {
  AI_DESCRIPTION_MAX,
  AI_DESCRIPTION_MIN,
} from "@/lib/schemas/ai-suggestion";
import {
  flattenCategories,
  seedDefinitionsOf,
} from "@/server/db/seed/catalogue-data";
import { attributeValuesSchema } from "@/server/domain/attributes";
import { ATTRIBUTE_CASES, ATTRIBUTE_CASE_KINDS } from "./cases";

// D17-A2: the set must stay true to the seeded categories — a renamed key or option fails here, not in a paid run.
const flat = flattenCategories();

describe("the attribute evaluation set", () => {
  it("has 15 cases with unique ids and every kind of case", () => {
    expect(ATTRIBUTE_CASES).toHaveLength(15);
    expect(new Set(ATTRIBUTE_CASES.map((c) => c.id)).size).toBe(15);
    expect(new Set(ATTRIBUTE_CASES.map((c) => c.kind))).toEqual(
      new Set(ATTRIBUTE_CASE_KINDS),
    );
  });

  describe.each(ATTRIBUTE_CASES)("$id", (c) => {
    const definitions = seedDefinitionsOf(c.categoryPath, flat);

    it("names a seeded leaf category", () => {
      expect(flat.find((f) => f.path === c.categoryPath)?.isLeaf).toBe(true);
    });

    it("expects a value or null for every attribute of the category, and nothing else", () => {
      expect(Object.keys(c.expected).sort()).toEqual(
        definitions.map((d) => d.key).sort(),
      );
    });

    it("expects only values the product form would accept", () => {
      const values = Object.fromEntries(
        Object.entries(c.expected).filter(([, value]) => value !== null),
      );
      const parsed = attributeValuesSchema(definitions, {
        complete: false,
      }).safeParse(values);
      expect(parsed.error?.issues ?? []).toEqual([]);
    });

    it("has a description the form would send", () => {
      const length = c.description.trim().length;
      expect(length).toBeGreaterThanOrEqual(AI_DESCRIPTION_MIN);
      expect(length).toBeLessThanOrEqual(AI_DESCRIPTION_MAX);
    });
  });
});
