/**
 * /buyer/products/<id> (D7-A2; matrix: product.view) — the buyer's product page.
 *
 * One read, through the domain, in one transaction (rule 4): `getProductDetail` answers by visibility (an
 * active product of an approved supplier), and RLS is the second layer. Everything the page shows comes from
 * the `ProductDetail` it returns. A product the buyer may not see, an unknown id and a malformed id are all
 * the same 404 (rule 6): `loadPage` turns the domain's NotFound into the buyer area's not-found page.
 *
 * Until D7-B2b `getProductDetail` is a stub that always answers NotFound, so this page is a 404 for every id;
 * the layout can be seen on /dev/style → "Product page".
 */
import { notFound } from "next/navigation";
import { z } from "zod";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { ProductDetailView } from "@/components/domain/product/product-detail-view";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { getProductDetail } from "@/server/domain/product-detail";
import { loadPage } from "@/server/http/load-page";

export default async function ProductPage({
  params,
}: PageProps<"/buyer/products/[productId]">) {
  const { actor } = await requireArea("/buyer");
  const { productId } = await params;
  // A malformed id is simply "no such product", not a database error.
  if (!z.uuid().safeParse(productId).success) notFound();

  const result = await loadPage(() =>
    withTx(actor, (tx) => getProductDetail(tx, actor, productId)),
  );
  if (!result.ok) return <ForbiddenPage area="buyer" />;

  return <ProductDetailView product={result.data} />;
}
