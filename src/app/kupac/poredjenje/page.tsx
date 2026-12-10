/**
 * /kupac/poredjenje?p=<id>,<id> (stretch S2, S2-A1; matrix: product.view — the Stretch row `compare.view` is
 * not a policy of its own yet) — up to four products side by side.
 *
 * The URL holds the products (reload-safe, a link somebody can send). Each one is read with the product page's
 * own read, `getProductDetail`, as the actor and in ONE transaction (rule 4) — so visibility, „Vaša cijena“ and
 * the stock badge are exactly the product page's, and nothing new reads the database. A product this
 * organization may not see, an unknown id and a malformed one are simply no column: the page never says that
 * such a product exists (rule 6).
 *
 * Afterwards the URL is corrected once if it named something else than what is shown (dropped ids, duplicates,
 * a fifth id) — like the catalogue's cleanup of stale filters, without a message.
 */
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { CompareSync } from "@/components/domain/compare/compare-sync";
import { CompareTable } from "@/components/domain/compare/compare-table";
import { EmptyState } from "@/components/domain/empty-state";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { TABLE_FRAME } from "@/components/domain/page-skeleton";
import { PageHeader } from "@/components/domain/shell/page-header";
import { Button } from "@/components/ui/button";
import { CATALOGUE_HREF } from "@/lib/products/catalogue-href";
import { toUrlSearchParams } from "@/lib/products/catalogue-url";
import {
  COMPARE_PARAM,
  compareHref,
  compareParamValue,
  readCompareParam,
} from "@/lib/products/compare";
import type { ProductDetail } from "@/lib/schemas/search";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { NotFound } from "@/server/domain/errors";
import { getProductDetail } from "@/server/domain/product-detail";
import { loadPage } from "@/server/http/load-page";

export default async function ComparePage({
  searchParams,
}: PageProps<"/kupac/poredjenje">) {
  const { actor } = await requireArea("/kupac");
  const query = toUrlSearchParams(await searchParams);
  const ids = readCompareParam(query);

  const loaded = await loadPage(() =>
    withTx(actor, async (tx) => {
      const products: ProductDetail[] = [];
      // One after the other: a transaction is one connection.
      for (const id of ids) {
        try {
          products.push(await getProductDetail(tx, actor, id));
        } catch (error) {
          // Not visible (any more): no column. Everything else is an error of the page.
          if (!(error instanceof NotFound)) throw error;
        }
      }
      return products;
    }),
  );
  if (!loaded.ok) return <ForbiddenPage area="buyer" />;
  const products = loaded.data;
  const shown = products.map((product) => product.id);

  const named = query.getAll(COMPARE_PARAM);
  if (
    named.length > 0 &&
    (named.length > 1 || named[0] !== compareParamValue(shown))
  ) {
    redirect(compareHref(shown));
  }

  const t = await getTranslations("catalogue.compare");
  return (
    <>
      <PageHeader title={t("title")} />
      {/* Only a URL that names products replaces the stored selection; the bare address leaves it alone. */}
      {named.length > 0 ? <CompareSync ids={shown} /> : null}
      {products.length < 2 ? (
        <div className={TABLE_FRAME}>
          <EmptyState
            message={t("empty")}
            action={
              <Button asChild>
                <Link href={CATALOGUE_HREF}>{t("emptyAction")}</Link>
              </Button>
            }
          />
        </div>
      ) : (
        <CompareTable products={products} />
      )}
    </>
  );
}
