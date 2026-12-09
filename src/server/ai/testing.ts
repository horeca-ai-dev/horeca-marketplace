/** Attribute definitions for the AI unit tests (not production code). */
import type { AttributeDefinition } from "@/server/domain/attributes";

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

/** A tray category: weight (number 0–500 kg), finish (enum), dishwasher-safe (boolean), note (text), an inactive one. */
export const TRAY_DEFINITIONS: AttributeDefinition[] = [
  def({
    key: "weight_kg",
    label: "Težina",
    type: "number",
    unit: "kg",
    minValue: "0",
    maxValue: "500",
  }),
  def({
    key: "finish",
    label: "Završna obrada",
    type: "enum",
    options: [
      { value: "matte", label: "Mat" },
      { value: "gloss", label: "Sjaj" },
    ],
  }),
  def({ key: "dishwasher", label: "Mašina za suđe", type: "boolean" }),
  def({ key: "note", label: "Napomena", type: "text" }),
  def({ key: "old_flag", label: "Staro", type: "boolean", isActive: false }),
];
