/**
 * /dobavljac/proizvodi (D6-A1): the supplier's own products — a compact table with server-side filters,
 * sort and paging, all in the URL (list-query.ts, table-url.ts).
 *
 * Reads in one transaction through the domain (rule 4): the list (own products only — the domain filters
 * by the actor's organization), each row's thumbnail (its first ready image), the leaf categories (names for the column and the filter) and the company
 * profile (a suspended supplier sees the list read-only). Postgres only, never Meilisearch (rule 12).
 *
 * Writes are the row actions (setProductStatusAction); the domain re-checks everything they offer.
 */
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { pageHref } from "@/components/domain/data-table/table-url";
import { PageHeader } from "@/components/domain/shell/page-header";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { readProductListQuery } from "@/lib/products/list-query";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { listLeafCategories } from "@/server/domain/categories";
import { getOrgProfile } from "@/server/domain/org-profile";
import { listMainImages } from "@/server/domain/product-images";
import { listProducts } from "@/server/domain/products";
import { loadPage } from "@/server/http/load-page";
import { NEW_PRODUCT_HREF } from "./hrefs";

/** searchParams as a query string (repeated keys kept), for the table-url helpers. */
function toQuery(params: Record<string, string | string[] | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const v of [value ?? []].flat()) query.append(key, v);
  }
  return query;
}
import { ProductsTable, type ProductRow } from "./products-table";
import { ProductsToolbar } from "./products-toolbar";

export default async function SupplierProductsPage({
  searchParams,
}: PageProps<"/dobavljac/proizvodi">) {
  const { actor } = await requireArea("/dobavljac");
  const params = await searchParams;
  const { input, filtered } = readProductListQuery(params);

  const result = await loadPage(() =>
    withTx(actor, async (tx) => {
      const page = await listProducts(tx, actor, input);
      return {
        page,
        // One query for the page's thumbnails: the first ready image of each product.
        mainImages: await listMainImages(
          tx,
          actor,
          page.items.map((p) => p.id),
        ),
        categories: await listLeafCategories(tx, actor),
        profile: await getOrgProfile(tx, actor),
      };
    }),
  );
  if (!result.ok) return <ForbiddenPage area="supplier" />;
  const { page, mainImages, categories, profile } = result.data;
  // A page past the end (an old link, the last row archived) is not "no products": go to page 1.
  if (page.items.length === 0 && input.page > 1) {
    redirect(pageHref("/dobavljac/proizvodi", toQuery(params), 1));
  }

  const readOnly = profile.status === "suspended";
  // The column shows the leaf's own name ("Vertikalni frižideri"): the full path wraps to three lines
  // in a narrow table. The path stays in the category filter and on the product's edit page.
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));
  const thumbnail = new Map(mainImages.map((i) => [i.productId, i.imageId]));
  const rows: ProductRow[] = page.items.map((p) => ({
    id: p.id,
    thumbnailId: thumbnail.get(p.id) ?? null,
    name: p.name,
    sku: p.sku,
    // A product on a category that was deactivated later keeps it; the label is then simply unknown.
    category: categoryName.get(p.categoryId) ?? null,
    basePriceCents: BigInt(p.basePriceCents),
    status: p.status,
    updated: formatDate(p.updatedAt),
  }));
  // With no products at all the empty state carries the (one) primary action instead.
  const catalogueEmpty = page.total === 0 && !filtered;

  const t = await getTranslations();
  return (
    <>
      <PageHeader
        title={t("nav.supplier.products")}
        description={t("products.description")}
        action={
          readOnly || catalogueEmpty ? undefined : (
            <Button asChild>
              <Link href={NEW_PRODUCT_HREF}>{t("products.add")}</Link>
            </Button>
          )
        }
      />
      {readOnly ? (
        <p
          role="status"
          className="mb-6 max-w-[70ch] rounded-md bg-attention-bg p-3 text-sm text-attention-text"
        >
          {t("products.suspended")}
        </p>
      ) : null}
      {catalogueEmpty ? null : (
        <ProductsToolbar
          categories={categories.map((c) => ({ id: c.id, label: c.label }))}
          filtered={filtered}
        />
      )}
      <ProductsTable
        rows={rows}
        readOnly={readOnly}
        filtered={filtered}
        pagination={{
          page: page.page,
          pageSize: page.pageSize,
          total: page.total,
        }}
      />
    </>
  );
}
