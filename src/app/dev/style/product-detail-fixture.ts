/**
 * A sample `ProductDetail` for the "Product page" section of /dev/style (D7-A2). `getProductDetail` is still a
 * stub (D7-B2b), so this is how the page's components can be looked at now. Typed against the contract
 * (`satisfies ProductDetail`): when the contract changes, this file stops compiling.
 *
 * Invented data — no real supplier, product or barcode. Preview only: nothing outside /dev imports it.
 *
 * The image ids do not exist, so the gallery shows the placeholder squares. To see real photos, pass ids of
 * `ready` images from the local database: /dev/style?images=<uuid>,<uuid> (see `parseSampleImageIds`).
 */
import { z } from "zod";
import { STOCK_BADGES, type ProductDetail } from "@/lib/schemas/search";

const FULL = {
  id: "0b6f7c2e-5a1d-4c3b-9e8f-1a2b3c4d5e01",
  supplierOrgId: "sample-supplier-org",
  supplierName: "Vetro Pro d.o.o.",
  categoryId: "0b6f7c2e-5a1d-4c3b-9e8f-1a2b3c4d5e13",
  categoryName: "Čaše za vodu",
  sku: "VP-CASA-300",
  name: "Čaša za vodu 30 cl, kaljeno staklo — pakovanje za ugostiteljstvo",
  brand: "Vetro Pro",
  unit: "piece",
  basePriceCents: 185,
  vatRateBps: 2100,
  minOrderQty: 12,
  orderStep: 6,
  stock: "in_stock",
  status: "active",
  description:
    "Čaša od kaljenog stakla za svakodnevnu upotrebu u restoranu i kafiću. Podnosi pranje u profesionalnoj mašini i slaganje jedne u drugu.\n\nIsporučuje se u kartonima od 6 komada.",
  gtin: "8600000000017",
  mpn: "VP-300-T",
  categoryPath: [
    { id: "0b6f7c2e-5a1d-4c3b-9e8f-1a2b3c4d5e11", name: "Posuđe i pribor" },
    { id: "0b6f7c2e-5a1d-4c3b-9e8f-1a2b3c4d5e12", name: "Čaše" },
    { id: "0b6f7c2e-5a1d-4c3b-9e8f-1a2b3c4d5e13", name: "Čaše za vodu" },
  ],
  images: [
    {
      imageId: "0b6f7c2e-5a1d-4c3b-9e8f-1a2b3c4d5e21",
      alt: "Čaša za vodu, pogled sprijeda",
      width: 1280,
      height: 1280,
    },
    {
      imageId: "0b6f7c2e-5a1d-4c3b-9e8f-1a2b3c4d5e22",
      alt: null,
      width: 1280,
      height: 960,
    },
    {
      imageId: "0b6f7c2e-5a1d-4c3b-9e8f-1a2b3c4d5e23",
      alt: "Šest čaša složenih u kartonu",
      width: 960,
      height: 1280,
    },
    {
      imageId: "0b6f7c2e-5a1d-4c3b-9e8f-1a2b3c4d5e24",
      alt: null,
      width: null,
      height: null,
    },
  ],
  attributes: [
    {
      key: "volume",
      label: "Zapremina",
      unit: "cl",
      value: 30,
      valueLabel: null,
    },
    {
      key: "height",
      label: "Visina",
      unit: "cm",
      value: 12.5,
      valueLabel: null,
    },
    {
      key: "material",
      label: "Materijal",
      unit: null,
      value: "tempered_glass",
      valueLabel: "Kaljeno staklo",
    },
    {
      key: "dishwasher_safe",
      label: "Pogodno za mašinu za pranje",
      unit: null,
      value: true,
      valueLabel: null,
    },
    {
      key: "stackable",
      label: "Slaže se jedna u drugu",
      unit: null,
      value: false,
      valueLabel: null,
    },
    {
      key: "colour",
      label: "Boja",
      unit: null,
      value: "Providna",
      valueLabel: null,
    },
  ],
  stockFetchedAt: "2026-11-29T13:32:00.000Z",
  // Stretch S1 (S1-B1): no volume tiers, no buyer price — samples with them come with S1-A1.
  priceTiers: [],
  yourPrice: null,
} satisfies ProductDetail;

/**
 * The states the section can show; the first is the default. One per value of the contract's stock badge
 * (spread from `STOCK_BADGES`, so a new value there needs a sample here or the build fails), plus `bare`.
 */
export const SAMPLE_VARIANTS = [...STOCK_BADGES, "bare"] as const;
export type SampleVariant = (typeof SAMPLE_VARIANTS)[number];

const VARIANTS: Record<SampleVariant, ProductDetail> = {
  in_stock: FULL,
  low_stock: { ...FULL, stock: "low_stock" },
  out_of_stock: { ...FULL, stock: "out_of_stock" },
  // The supplier's stock service never answered: no badge time either.
  unknown: { ...FULL, stock: "unknown", stockFetchedAt: null },
  // The least a product can have: no photos, no description, no identifiers, no attributes.
  bare: {
    ...FULL,
    name: "Šećer kristal",
    sku: "SEC-25",
    brand: null,
    gtin: null,
    mpn: null,
    description: null,
    unit: "kg",
    basePriceCents: 112,
    vatRateBps: 700,
    minOrderQty: 1,
    orderStep: 1,
    images: [],
    attributes: [],
  },
};

export function readSampleVariant(value: string | undefined): SampleVariant {
  return SAMPLE_VARIANTS.find((variant) => variant === value) ?? "in_stock";
}

/** At most this many ids from `?images=` are used. */
export const SAMPLE_IMAGES_MAX = 8;

/**
 * `?images=<uuid>,<uuid>` → the ids to show in place of the sample's invented ones. Each must be a uuid;
 * anything else is dropped, as are repeats and everything past SAMPLE_IMAGES_MAX. No database read: the ids
 * only end up in <img> URLs of the media route, which does its own checks (login, `ready` image).
 */
export function parseSampleImageIds(value: string | undefined): string[] {
  if (!value) return [];
  const ids = value
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter((part) => z.uuid().safeParse(part).success);
  return [...new Set(ids)].slice(0, SAMPLE_IMAGES_MAX);
}

/** The sample for a variant; `imageIds` (from `?images=`) replace its photos when there are any. */
export function sampleProduct(
  variant: SampleVariant,
  imageIds: string[] = [],
): ProductDetail {
  const product = VARIANTS[variant];
  if (imageIds.length === 0) return product;
  return {
    ...product,
    images: imageIds.map((imageId) => ({
      imageId,
      alt: null,
      width: null,
      height: null,
    })),
  };
}
