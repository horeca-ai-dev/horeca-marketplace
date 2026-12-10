/**
 * /dobavljac/proizvodi/<id>/izmjena (D6-A2; matrix: product.update — every supplier member): the product
 * form with the saved values. The target of a row click in the product table.
 *
 * Reads in one transaction through the domain (rule 4). `getProduct` answers by VISIBILITY — it also
 * returns another supplier's active product — so the page itself insists on the actor's own: anything
 * else is a 404, never "you may not edit this" (rule 6). The domain's `updateProduct` checks again.
 *
 * The form is drawn for `?category=<id>` when the user has just chosen another category, otherwise for
 * the saved one. A saved category that is no longer offered leaves the picker empty with the reason.
 * An archived product and a suspended supplier get the form read-only, with the reason.
 * With AI on (`AI_ENABLED`, stretch S3, D17-A1) also the attribute suggestion behind `?ai=<requestId>`.
 */
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { PageHeader } from "@/components/domain/shell/page-header";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { env } from "@/env";
import {
  AI_SUGGESTION_PARAM,
  readSuggestionParam,
} from "@/lib/products/attribute-suggestion";
import { productFormValues } from "@/lib/products/product-form";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { NotFound } from "@/server/domain/errors";
import { getOrgProfile } from "@/server/domain/org-profile";
import { listProductImages } from "@/server/domain/product-images";
import { getProduct } from "@/server/domain/products";
import { loadPage } from "@/server/http/load-page";
import {
  loadFormCategories,
  loadSuggestion,
  readCategoryParam,
} from "@/app/dobavljac/proizvodi/form-data";
import { CATEGORY_PARAM } from "@/app/dobavljac/proizvodi/hrefs";
import { ProductForm } from "@/app/dobavljac/proizvodi/product-form";
import { ProductImages } from "@/app/dobavljac/proizvodi/product-images";

export default async function EditProductPage({
  params,
  searchParams,
}: PageProps<"/dobavljac/proizvodi/[productId]/izmjena">) {
  const { actor } = await requireArea("/dobavljac");
  const { productId } = await params;
  // A malformed id is simply "no such product", not a database error.
  if (!z.uuid().safeParse(productId).success) notFound();
  const query = await searchParams;
  const chosen = readCategoryParam(query[CATEGORY_PARAM]);
  const suggestionId = readSuggestionParam(query[AI_SUGGESTION_PARAM]);

  const result = await loadPage(() =>
    withTx(actor, async (tx) => {
      const product = await getProduct(tx, actor, productId);
      if (product.supplierOrgId !== actor.orgId) throw new NotFound();
      return {
        product,
        profile: await getOrgProfile(tx, actor),
        form: await loadFormCategories(tx, actor, chosen ?? product.categoryId),
        images: await listProductImages(tx, actor, product.id),
        suggestion: await loadSuggestion(tx, actor, suggestionId),
      };
    }),
  );
  if (!result.ok) return <ForbiddenPage area="supplier" />;
  const { product, profile, form, images, suggestion } = result.data;

  const readOnly =
    product.status === "archived"
      ? "archived"
      : profile.status === "suspended"
        ? "suspended"
        : null;

  const t = await getTranslations();
  return (
    <>
      <PageHeader
        title={t("products.editTitle")}
        description={`${product.name} · ${t("products.sku", { sku: product.sku })}`}
      />
      <p className="mb-8 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <StatusBadge entity="product" status={product.status} />
        {t("products.form.statusHint")}
      </p>
      <ProductForm
        productId={product.id}
        // A live product must stay complete: buyers see it (the domain applies the same rule).
        complete={product.status === "active"}
        readOnly={readOnly}
        categories={form.categories}
        category={form.category}
        categoryGone={form.category === null}
        // Off (the default, and production) or a read-only form: no AI button at all.
        ai={env.AI_ENABLED && readOnly === null ? { suggestion } : null}
        initial={productFormValues(
          product,
          form.category?.id ?? "",
          form.category?.definitions ?? [],
        )}
      />
      <ProductImages
        productId={product.id}
        productName={product.name}
        // Only what the section draws: id, alt, status.
        images={images.map(({ id, alt, status }) => ({ id, alt, status }))}
        readOnly={readOnly}
      />
    </>
  );
}
