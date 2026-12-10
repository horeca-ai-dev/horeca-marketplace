/**
 * /kupac/proizvodi/<id> (D7-A2; matrix: product.view) — the buyer's product page.
 *
 * One read, through the domain, in one transaction (rule 4): `getProductDetail` answers by visibility (an
 * active product of an approved supplier), and RLS is the second layer. Everything the page shows comes from
 * the `ProductDetail` it returns. A product the buyer may not see, an unknown id and a malformed id are all
 * the same 404 (rule 6): `loadPage` turns the domain's NotFound into the buyer area's not-found page.
 *
 * For a BUYER the same transaction also reads the contract state with the product's supplier
 * (`getAgreementWith`; matrix: agreement.view) — the buy block then offers "Zatražite ugovor" or shows the
 * state (D9-A3). A supplier or the platform admin who opens the page gets no such read and no such block.
 */
import { notFound } from "next/navigation";
import { z } from "zod";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { ProductDetailView } from "@/components/domain/product/product-detail-view";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { getAgreementWith } from "@/server/domain/agreements";
import { getProductDetail } from "@/server/domain/product-detail";
import { loadPage } from "@/server/http/load-page";

export default async function ProductPage({
  params,
}: PageProps<"/kupac/proizvodi/[productId]">) {
  const { actor } = await requireArea("/kupac");
  const { productId } = await params;
  // A malformed id is simply "no such product", not a database error.
  if (!z.uuid().safeParse(productId).success) notFound();

  const result = await loadPage(() =>
    withTx(actor, async (tx) => {
      const product = await getProductDetail(tx, actor, productId);
      // Only a buyer has contracts to ask for: for anyone else nothing is read and the page is as before.
      const agreement =
        actor.orgType === "buyer"
          ? await getAgreementWith(tx, actor, product.supplierOrgId)
          : undefined;
      return { product, agreement };
    }),
  );
  if (!result.ok) return <ForbiddenPage area="buyer" />;

  return (
    <ProductDetailView
      product={result.data.product}
      agreement={result.data.agreement}
    />
  );
}
