/** Attribute definitions and a search vocabulary for the AI unit tests (not production code). */
import type { AttributeDefinition } from "@/server/domain/attributes";
import type { SearchVocabulary } from "./search-prompt";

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

/**
 * A search vocabulary for the S4 unit tests: Posuđe (c1, attribute `material`) > Tacne (c2, its own `dishwasher_safe`
 * and `diameter_cm`); Tekstil (c3, attribute `color`, another branch); two suppliers.
 */
export const SEARCH_VOCABULARY: SearchVocabulary = {
  categories: [
    {
      handle: "c1",
      id: "11111111-1111-4111-8111-111111111101",
      name: "Posuđe",
      parentId: null,
      attributes: [
        {
          key: "material",
          label: "Materijal",
          type: "enum",
          unit: null,
          options: [
            { value: "inox", label: "Nerđajući čelik" },
            { value: "porcelain", label: "Porcelan" },
          ],
          min: null,
          max: null,
        },
      ],
    },
    {
      handle: "c2",
      id: "11111111-1111-4111-8111-111111111102",
      name: "Posuđe > Tacne",
      parentId: "11111111-1111-4111-8111-111111111101",
      attributes: [
        {
          key: "dishwasher_safe",
          label: "Za mašinu za sudove",
          type: "boolean",
          unit: null,
          options: null,
          min: null,
          max: null,
        },
        {
          key: "diameter_cm",
          label: "Prečnik",
          type: "number",
          unit: "cm",
          options: null,
          min: 0,
          max: 200,
        },
      ],
    },
    {
      handle: "c3",
      id: "11111111-1111-4111-8111-111111111103",
      name: "Tekstil",
      parentId: null,
      attributes: [
        {
          key: "color",
          label: "Boja",
          type: "enum",
          unit: null,
          options: [{ value: "white", label: "Bijela" }],
          min: null,
          max: null,
        },
      ],
    },
  ],
  suppliers: [
    {
      handle: "s1",
      id: "supplierOrgIdAAAAAAAAAAAAAAAAAAA",
      name: "Gastro Oprema",
    },
    {
      handle: "s2",
      id: "supplierOrgIdBBBBBBBBBBBBBBBBBBB",
      name: "Stolni Servis",
    },
  ],
};
