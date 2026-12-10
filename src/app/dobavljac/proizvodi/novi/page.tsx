/**
 * /dobavljac/proizvodi/novi (D6-A2; matrix: product.create — every supplier member): the product form,
 * empty. Saving creates a DRAFT and opens its edit page, where images are added.
 *
 * Reads in one transaction through the domain (rule 4): the leaf categories, the attribute definitions
 * of the chosen category (`?category=<id>`, written by the form's category picker) and the company
 * profile — a suspended supplier cannot change its catalogue, so it gets the reason instead of a form.
 * With AI on (`AI_ENABLED`, stretch S3, D17-A1) also the attribute suggestion behind `?ai=<requestId>`.
 */
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { PageHeader } from "@/components/domain/shell/page-header";
import { Button } from "@/components/ui/button";
import { env } from "@/env";
import {
  AI_SUGGESTION_PARAM,
  readSuggestionParam,
} from "@/lib/products/attribute-suggestion";
import { emptyProductForm } from "@/lib/products/product-form";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { getOrgProfile } from "@/server/domain/org-profile";
import { loadPage } from "@/server/http/load-page";
import {
  loadFormCategories,
  loadSuggestion,
  readCategoryParam,
} from "@/app/dobavljac/proizvodi/form-data";
import { CATEGORY_PARAM } from "@/app/dobavljac/proizvodi/hrefs";
import { ProductForm } from "@/app/dobavljac/proizvodi/product-form";

export default async function NewProductPage({
  searchParams,
}: PageProps<"/dobavljac/proizvodi/novi">) {
  const { actor } = await requireArea("/dobavljac");
  const query = await searchParams;
  const categoryId = readCategoryParam(query[CATEGORY_PARAM]);
  const suggestionId = readSuggestionParam(query[AI_SUGGESTION_PARAM]);

  const result = await loadPage(() =>
    withTx(actor, async (tx) => ({
      profile: await getOrgProfile(tx, actor),
      form: await loadFormCategories(tx, actor, categoryId),
      suggestion: await loadSuggestion(tx, actor, suggestionId),
    })),
  );
  if (!result.ok) return <ForbiddenPage area="supplier" />;
  const { profile, form, suggestion } = result.data;

  const t = await getTranslations();
  if (profile.status === "suspended") {
    return (
      <>
        <PageHeader title={t("products.newTitle")} />
        <p
          role="status"
          className="mb-6 max-w-[70ch] rounded-md bg-attention-bg p-3 text-sm text-attention-text"
        >
          {t("products.suspended")}
        </p>
        <Button asChild variant="secondary">
          <Link href="/dobavljac/proizvodi">{t("products.form.back")}</Link>
        </Button>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={t("products.newTitle")}
        description={t("products.form.newDescription")}
      />
      <ProductForm
        complete={false}
        readOnly={null}
        categories={form.categories}
        category={form.category}
        // Off (the default, and production): the form offers no AI button at all.
        ai={env.AI_ENABLED ? { suggestion } : null}
        initial={emptyProductForm(
          form.category?.id ?? "",
          form.category?.definitions ?? [],
        )}
      />
    </>
  );
}
