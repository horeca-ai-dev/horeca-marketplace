/**
 * Loading state of /kupac/proizvodi/<id>: the product page's own skeleton. Without it nothing changed on screen
 * until the product was read (the catalogue's loading.tsx is in its route group and does not apply here).
 */
import { ProductDetailSkeleton } from "@/components/domain/product/product-detail-skeleton";

export default function Loading() {
  return <ProductDetailSkeleton />;
}
