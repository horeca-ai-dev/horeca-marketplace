/**
 * A sample `ProductSearchResult` for the "Catalogue" section of /dev/style (D7-A1). It shows the grid,
 * the facets and the states without a database or a search index. Typed against the
 * contract (`satisfies`): when the contract changes, this file stops compiling.
 *
 * Invented data — no real supplier or product. Preview only: nothing outside /dev imports it.
 *
 * - The tiles at positions 5 and 6 are `low_stock` and `out_of_stock`: next to each other in a row at 2, 3
 *   and 4 columns, to judge whether two badges of the same (attention) tone can be told apart.
 * - The facets follow `?categoryId=` (a three-root sample tree): the path, the sub-categories and — once a
 *   category is chosen — one attribute filter of each type. The tiles themselves are never filtered.
 * - 20 products in pages of 8, so the pagination has a first, a middle and a short last page.
 * - The image ids do not exist (placeholder squares); `?images=<uuid>,<uuid>` puts real `ready` images on
 *   the tiles, in turn (`parseSampleImageIds` in product-detail-fixture.ts — the same parameter).
 */
import {
  categoryPathOf,
  type CategoryStep,
} from "@/lib/products/category-path";
import type {
  ProductCard,
  ProductSearchResult,
  SearchFacets,
} from "@/lib/schemas/search";

const id = (suffix: string) => `0b6f7c2e-5a1d-4c3b-9e8f-1a2b3c4d${suffix}`;

const SUPPLIERS = {
  vetro: { id: "sample-supplier-vetro", name: "Vetro Pro d.o.o." },
  oprema: { id: "sample-supplier-oprema", name: "HoReCa Oprema Bar d.o.o." },
  zeta: { id: "sample-supplier-zeta", name: "Voćar Zeta d.o.o." },
  durmitor: { id: "sample-supplier-durmitor", name: "Mesnica Durmitor d.o.o." },
} as const;

const CATEGORIES = {
  glasses: { id: id("a001"), name: "Čaše za vodu" },
  fridges: { id: id("a002"), name: "Frižideri" },
  oils: { id: id("a003"), name: "Ulja" },
  meat: { id: id("a004"), name: "Suhomesnati proizvodi" },
} as const;

type Sample = Omit<
  ProductCard,
  "id" | "supplierOrgId" | "supplierName" | "categoryId" | "categoryName"
> & {
  supplier: keyof typeof SUPPLIERS;
  category: keyof typeof CATEGORIES;
};

const photo = (suffix: string, alt: string | null = null) => ({
  imageId: id(suffix),
  alt,
});

const SAMPLES: Sample[] = [
  {
    supplier: "vetro",
    category: "glasses",
    sku: "VP-CASA-300",
    name: "Čaša za vodu 30 cl, kaljeno staklo — pakovanje za ugostiteljstvo",
    brand: "Vetro Pro",
    unit: "piece",
    basePriceCents: 185,
    vatRateBps: 2100,
    minOrderQty: 12,
    orderStep: 6,
    stock: "in_stock",
    mainImage: photo("b001", "Čaša za vodu, pogled sprijeda"),
  },
  {
    supplier: "oprema",
    category: "fridges",
    sku: "HO-FR-700",
    name: "Profesionalni frižider za restoran, 700 l, inox",
    brand: "Frigo Line",
    unit: "piece",
    basePriceCents: 123456,
    vatRateBps: 2100,
    minOrderQty: 1,
    orderStep: 1,
    stock: "in_stock",
    mainImage: photo("b002"),
  },
  {
    supplier: "zeta",
    category: "oils",
    sku: "VZ-ULJE-5",
    name: "Maslinovo ulje ekstra djevičansko, 5 l",
    brand: null,
    unit: "l",
    basePriceCents: 7800,
    vatRateBps: 700,
    minOrderQty: 5,
    orderStep: 5,
    stock: "in_stock",
    mainImage: photo("b003"),
  },
  {
    supplier: "durmitor",
    category: "meat",
    sku: "MD-PRS-500",
    name: "Njeguški pršut",
    brand: null,
    unit: "kg",
    basePriceCents: 2980,
    vatRateBps: 700,
    minOrderQty: 1,
    orderStep: 1,
    stock: "in_stock",
    // No photo: the placeholder square.
    mainImage: null,
  },
  {
    supplier: "vetro",
    category: "glasses",
    sku: "VP-CASA-450",
    name: "Čaša za sok 45 cl, kaljeno staklo",
    brand: "Vetro Pro",
    unit: "box",
    basePriceCents: 1490,
    vatRateBps: 2100,
    minOrderQty: 2,
    orderStep: 2,
    stock: "low_stock",
    mainImage: photo("b005"),
  },
  {
    supplier: "oprema",
    category: "fridges",
    sku: "HO-FR-350",
    name: "Podpultni frižider, 350 l, dvoja vrata",
    brand: "Frigo Line",
    unit: "piece",
    basePriceCents: 98710,
    vatRateBps: 2100,
    minOrderQty: 1,
    orderStep: 1,
    stock: "out_of_stock",
    mainImage: photo("b006"),
  },
  {
    supplier: "zeta",
    category: "oils",
    sku: "VZ-SUN-10",
    name: "Suncokretovo ulje za fritezu, kanister 10 l — dugotrajno prženje na visokim temperaturama",
    brand: "Zlatno polje",
    unit: "pack",
    basePriceCents: 1111111,
    vatRateBps: 1500,
    minOrderQty: 1,
    orderStep: 1,
    stock: "unknown",
    mainImage: photo("b007"),
  },
  {
    supplier: "durmitor",
    category: "meat",
    sku: "MD-KOB-1",
    name: "Domaća kobasica, dimljena",
    brand: null,
    unit: "kg",
    basePriceCents: 1290,
    vatRateBps: 700,
    minOrderQty: 2,
    orderStep: 1,
    stock: "in_stock",
    mainImage: photo("b008"),
  },
];

export const SAMPLE_PAGE_SIZE = SAMPLES.length;
export const SAMPLE_TOTAL = 20;
export const SAMPLE_PAGE_COUNT = Math.ceil(SAMPLE_TOTAL / SAMPLE_PAGE_SIZE);

/** A small tree above the tiles' categories, so the panel has a path and sub-categories to show. */
const TREE = [
  {
    id: id("a100"),
    name: "Kuhinjska oprema",
    count: 5,
    children: [{ ...CATEGORIES.fridges, count: 5, children: [] }],
  },
  {
    id: id("a200"),
    name: "Posuđe i pribor",
    count: 6,
    children: [{ ...CATEGORIES.glasses, count: 6, children: [] }],
  },
  {
    id: id("a300"),
    name: "Namirnice",
    count: 9,
    children: [
      { ...CATEGORIES.oils, count: 5, children: [] },
      { ...CATEGORIES.meat, count: 4, children: [] },
    ],
  },
];
type SampleNode =
  (typeof TREE)[number] | (typeof TREE)[number]["children"][number];

const find = (
  nodes: readonly SampleNode[],
  nodeId: string,
): SampleNode | null => {
  for (const node of nodes) {
    if (node.id === nodeId) return node;
    const below = find(node.children, nodeId);
    if (below) return below;
  }
  return null;
};

/** The path to a sample category, root first; `[]` for an id the sample tree does not have. */
export function sampleCategoryPath(
  categoryId: string | undefined,
): CategoryStep[] {
  return categoryId === undefined ? [] : categoryPathOf(TREE, categoryId);
}

/** The direct sub-categories of the chosen sample category; the roots when none (or an unknown one) is chosen. */
function subCategories(
  categoryId: string | undefined,
): SearchFacets["categories"] {
  const chosen = categoryId === undefined ? null : find(TREE, categoryId);
  return (chosen ? chosen.children : TREE).map(({ id, name, count }) => ({
    id,
    name,
    count,
  }));
}

const FACETS = {
  suppliers: [
    { ...SUPPLIERS.vetro, count: 6 },
    { ...SUPPLIERS.oprema, count: 5 },
    { ...SUPPLIERS.zeta, count: 5 },
    { ...SUPPLIERS.durmitor, count: 4 },
  ],
  priceRange: { minCents: 185, maxCents: 1111111 },
} satisfies Omit<SearchFacets, "categories" | "attributes">;

// One of each type the filter panel draws. Returned only when a category is chosen (the contract).
const ATTRIBUTE_FACETS = [
  {
    key: "material",
    label: "Materijal",
    type: "enum",
    unit: null,
    values: [
      { value: "inox", label: "Inox", count: 7 },
      { value: "staklo", label: "Kaljeno staklo", count: 6 },
      { value: "plastika", label: "Plastika", count: 0 },
    ],
  },
  {
    key: "dishwasher_safe",
    label: "Pranje u mašini",
    type: "boolean",
    trueCount: 9,
    falseCount: 4,
  },
  {
    key: "capacity_l",
    label: "Zapremina",
    type: "number",
    unit: "l",
    min: 0.3,
    max: 700,
  },
  // No result has a value: the fields are drawn, without the "the other filters allow …" hint.
  {
    key: "power_w",
    label: "Snaga",
    type: "number",
    unit: "W",
    min: null,
    max: null,
  },
] satisfies SearchFacets["attributes"];

const NO_FACETS = {
  categories: [],
  suppliers: [],
  priceRange: null,
  attributes: [],
} satisfies SearchFacets;

export const CATALOGUE_SAMPLES = ["results", "empty"] as const;
export type CatalogueSample = (typeof CATALOGUE_SAMPLES)[number];

export function readCatalogueSample(
  value: string | undefined,
): CatalogueSample {
  return CATALOGUE_SAMPLES.find((sample) => sample === value) ?? "results";
}

const hex2 = (n: number) => n.toString(16).padStart(2, "0");

/**
 * The sample result. `page` is kept between 1 and the last page; `imageIds` (from `?images=`) replace the
 * invented photos in turn — the tile without a photo stays without one.
 */
export function sampleSearchResult({
  sample = "results",
  page = 1,
  imageIds = [],
  categoryId,
}: {
  sample?: CatalogueSample;
  /** Changes the facets only (path, sub-categories, attribute filters) — the sample does not filter. */
  categoryId?: string;
  page?: number;
  imageIds?: string[];
} = {}): ProductSearchResult {
  if (sample === "empty") {
    return {
      items: [],
      total: 0,
      page: 1,
      pageSize: SAMPLE_PAGE_SIZE,
      facets: NO_FACETS,
      ignoredFilters: { attributes: [], suppliers: [] },
    };
  }
  const current = Math.min(
    Math.max(1, Math.trunc(page) || 1),
    SAMPLE_PAGE_COUNT,
  );
  const onPage = Math.min(
    SAMPLE_PAGE_SIZE,
    SAMPLE_TOTAL - (current - 1) * SAMPLE_PAGE_SIZE,
  );
  const items = SAMPLES.slice(0, onPage).map(
    ({ supplier, category, ...card }, index): ProductCard => ({
      ...card,
      id: id(`${hex2(current)}${hex2(index)}`),
      supplierOrgId: SUPPLIERS[supplier].id,
      supplierName: SUPPLIERS[supplier].name,
      categoryId: CATEGORIES[category].id,
      categoryName: CATEGORIES[category].name,
      mainImage:
        card.mainImage && imageIds.length > 0
          ? { ...card.mainImage, imageId: imageIds[index % imageIds.length]! }
          : card.mainImage,
    }),
  );
  return {
    items,
    total: SAMPLE_TOTAL,
    page: current,
    pageSize: SAMPLE_PAGE_SIZE,
    facets: {
      ...FACETS,
      categories: subCategories(categoryId),
      attributes: categoryId === undefined ? [] : ATTRIBUTE_FACETS,
    },
    ignoredFilters: { attributes: [], suppliers: [] },
  };
}
