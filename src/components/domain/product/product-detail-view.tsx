/**
 * The buyer's product page, drawn from a `ProductDetail` and nothing else (D7-A2; DESIGN.md → Shopping mode →
 * Product page). Used by the route (`/kupac/proizvodi/[productId]`) and by the sample on /dev/style.
 *
 *   desktop (lg+):  gallery in the left half · buy block in the right half, pinned (sticky) while the left
 *                   side scrolls · description and specification below
 *   below lg:       gallery, buy block, description, specification — in that order; the add area is a bar
 *                   fixed to the bottom (see AddToCart), so the page keeps room for it at its end
 *
 * No "use client": a Server Component; only the gallery and the add area are client code.
 */
import { useTranslations } from "next-intl";
import type { AgreementState } from "@/lib/schemas/agreement";
import type { ProductDetail } from "@/lib/schemas/search";
import { Breadcrumb } from "./breadcrumb";
import { BuyBlock } from "./buy-block";
import { ProductGallery } from "./product-gallery";
import { SpecificationList } from "./specification-list";

export function ProductDetailView({
  product,
  agreement,
}: {
  product: ProductDetail;
  /** Only for a buyer: the contract state with the product's supplier (BuyBlock). */
  agreement?: AgreementState;
}) {
  const t = useTranslations("catalogue.product");
  return (
    // max-lg:pb-44: room for the fixed add bar at its tallest (two-line limit, out-of-stock note, "U korpi").
    <article className="max-lg:pb-44">
      <Breadcrumb path={product.categoryPath} />
      <div className="grid gap-8 lg:grid-cols-2">
        <ProductGallery images={product.images} productName={product.name} />
        <div className="lg:sticky lg:top-4 lg:self-start">
          <BuyBlock product={product} agreement={agreement} />
        </div>
      </div>

      {product.description ? (
        <section className="mt-12 max-w-3xl">
          <h2 className="text-xl">{t("description")}</h2>
          <p className="mt-3 whitespace-pre-line">{product.description}</p>
        </section>
      ) : null}

      <section className="mt-12">
        <h2 className="mb-4 text-xl">{t("specification")}</h2>
        <SpecificationList product={product} />
      </section>
    </article>
  );
}
