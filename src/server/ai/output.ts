/**
 * The model's answer → the fields the form may show (stretch S3, D17-B1). Pure, unit-tested.
 *
 * The answer is untrusted even with structured outputs: every value is checked ONE BY ONE with the category's
 * generated attribute schema (`attributeValuesSchema`, the same one that validates a saved product), so one bad value
 * does not throw away the good ones.
 *   - null → the description did not say: left out, not counted
 *   - a key that is not an active attribute of the category → dropped and counted
 *   - a value the schema refuses (off the enum, out of range, wrong type) → dropped and counted
 * Not an object at all → `null` (the caller fails the request with INVALID_OUTPUT).
 */
import type { SuggestedAttribute } from "@/lib/schemas/ai-suggestion";
import {
  attributeValuesSchema,
  type AttributeDefinition,
} from "@/server/domain/attributes";

export type CheckedSuggestion = {
  fields: SuggestedAttribute[];
  droppedCount: number;
};

export function checkSuggestion(
  definitions: readonly AttributeDefinition[],
  answer: unknown,
): CheckedSuggestion | null {
  if (typeof answer !== "object" || answer === null || Array.isArray(answer)) {
    return null;
  }
  const given = answer as Record<string, unknown>;
  const active = definitions.filter((def) => def.isActive);
  const activeKeys = new Set(active.map((def) => def.key));

  let droppedCount = Object.entries(given).filter(
    ([key, value]) => value !== null && !activeKeys.has(key),
  ).length;
  const fields: SuggestedAttribute[] = [];
  for (const def of active) {
    if (!Object.hasOwn(given, def.key)) continue;
    const value = given[def.key];
    if (value === null || value === undefined) continue;
    const parsed = attributeValuesSchema([def], { complete: false }).safeParse({
      [def.key]: value,
    });
    if (parsed.success) {
      fields.push({
        key: def.key,
        value: parsed.data[def.key] as SuggestedAttribute["value"],
      });
    } else {
      droppedCount += 1;
    }
  }
  return { fields, droppedCount };
}
