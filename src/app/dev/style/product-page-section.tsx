/**
 * /dev/style → "Product page" (D7-A2): the real components of the buyer's product page, drawn from the sample
 * ProductDetail — the route itself answers 404 until `getProductDetail` is real (D7-B2b).
 *
 *   ?product=in_stock | low_stock | out_of_stock | unknown | bare    which sample
 *   ?images=<uuid>,<uuid>                                 real `ready` image ids instead of the invented ones
 *
 * Two things differ from the real page, both only here: the page has a second H1 (this sheet has its own), and
 * below `lg` the sample sits in a frame of its own height, so the add bar is fixed to the FRAME's bottom
 * instead of covering the rest of this sheet (a transformed box is the containing block of `position: fixed`).
 */
import Link from "next/link";
import { ProductDetailView } from "@/components/domain/product/product-detail-view";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { PreviewCart } from "./preview-cart";
import {
  SAMPLE_VARIANTS,
  parseSampleImageIds,
  readSampleVariant,
  sampleProduct,
  type SampleVariant,
} from "./product-detail-fixture";
import { Section } from "./section";

type Params = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const VARIANT_LABELS: Record<SampleVariant, string> = {
  in_stock: "In stock",
  low_stock: "Low stock",
  out_of_stock: "Out of stock",
  unknown: "Availability unknown",
  bare: "No photos, no attributes",
};

export function ProductPageSection({ searchParams }: { searchParams: Params }) {
  const variant = readSampleVariant(one(searchParams.product));
  const imageIds = parseSampleImageIds(one(searchParams.images));
  const href = (next: SampleVariant) => {
    const params = new URLSearchParams({ product: next });
    if (imageIds.length > 0) params.set("images", imageIds.join(","));
    return `/dev/style?${params.toString()}#product-page`;
  };

  return (
    <div id="product-page">
      <Section
        title="Product page"
        note="The buyer's product page (D7-A2) from a sample ProductDetail. Add ?images=<uuid>,<uuid> (ready image ids from your database) to see real photos. The add button works on a pretend cart kept in this page's memory (nothing is saved, no drawer)."
      >
        <div className="mb-6 flex flex-wrap gap-2">
          {SAMPLE_VARIANTS.map((name) => (
            <Button
              key={name}
              asChild
              variant="ghost"
              className={cn(name === variant && "bg-selected font-semibold")}
            >
              <Link
                href={href(name)}
                scroll={false}
                aria-current={name === variant || undefined}
              >
                {VARIANT_LABELS[name]}
              </Link>
            </Button>
          ))}
        </div>
        <div className="max-lg:h-[85dvh] max-lg:[transform:translateZ(0)] max-lg:overflow-hidden max-lg:rounded-md max-lg:border max-lg:border-border">
          <div className="max-lg:h-full max-lg:overflow-y-auto max-lg:px-4">
            {/* The key resets the gallery and the stepper when another sample is chosen. */}
            <PreviewCart>
              <ProductDetailView
                key={`${variant}:${imageIds.join(",")}`}
                product={sampleProduct(variant, imageIds)}
              />
            </PreviewCart>
          </div>
        </div>
      </Section>
    </div>
  );
}
