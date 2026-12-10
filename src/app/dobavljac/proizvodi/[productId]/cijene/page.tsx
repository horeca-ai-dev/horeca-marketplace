/**
 * /dobavljac/proizvodi/<id>/cijene (stretch S1, S1-A1; ADR 017; matrix: price.viewBuyerSpecific to read,
 * priceTier.manage / buyerPrice.manage to write — every supplier member): the price editor of one own product.
 * Volume tiers (the whole list is saved at once) and buyer prices (added and deleted, never edited).
 *
 * Its own page, not a section of the product form: that form already has the view's one green button.
 *
 * Reads in one transaction through the domain (rule 4). As on the edit page, `getProduct` answers by visibility,
 * so the page insists on the actor's own product (anything else is a 404, rule 6); `getProductPricing` checks
 * again. The buyers that can be named are the supplier's ACTIVE contracts (`listAgreements`), and "today" is the
 * database's date in Podgorica — the same clock the domain compares a period with.
 *
 * An archived product and a suspended supplier get the editor read-only, with the reason.
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { PageHeader } from "@/components/domain/shell/page-header";
import { TEXT_LINK } from "@/components/domain/text-link";
import { formatMoney } from "@/lib/format";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { listAgreements } from "@/server/domain/agreements";
import { NotFound } from "@/server/domain/errors";
import { getOrgProfile } from "@/server/domain/org-profile";
import { getProductPricing, todayInAppTimeZone } from "@/server/domain/prices";
import { getProduct } from "@/server/domain/products";
import { loadPage } from "@/server/http/load-page";
import { editProductHref } from "@/app/dobavljac/proizvodi/hrefs";
import { BuyerPrices } from "./buyer-prices";
import { TierEditor } from "./tier-editor";

/** More active contracts than this are not offered in the dialog (the schema's largest page). */
const MAX_BUYERS = 100;

export default async function ProductPricesPage({
  params,
}: PageProps<"/dobavljac/proizvodi/[productId]/cijene">) {
  const { actor } = await requireArea("/dobavljac");
  const { productId } = await params;
  // A malformed id is simply "no such product", not a database error.
  if (!z.uuid().safeParse(productId).success) notFound();

  const result = await loadPage(() =>
    withTx(actor, async (tx) => {
      const product = await getProduct(tx, actor, productId);
      if (product.supplierOrgId !== actor.orgId) throw new NotFound();
      return {
        product,
        profile: await getOrgProfile(tx, actor),
        pricing: await getProductPricing(tx, actor, product.id),
        agreements: await listAgreements(tx, actor, {
          status: "active",
          pageSize: MAX_BUYERS,
        }),
        today: await todayInAppTimeZone(tx),
      };
    }),
  );
  if (!result.ok) return <ForbiddenPage area="supplier" />;
  const { product, profile, pricing, agreements, today } = result.data;

  const readOnly =
    product.status === "archived"
      ? "archived"
      : profile.status === "suspended"
        ? "suspended"
        : null;

  const t = await getTranslations();
  const unit = t(`catalogue.units.${product.unit}`);
  return (
    <>
      <PageHeader
        title={t("products.prices.title")}
        description={`${product.name} · ${t("products.sku", { sku: product.sku })}`}
      />
      <div className="flex max-w-3xl flex-col gap-8">
        <p className="text-sm">
          <Link href={editProductHref(product.id)} className={TEXT_LINK}>
            {t("products.prices.back")}
          </Link>
        </p>
        {readOnly ? (
          <p
            role="status"
            className="max-w-[70ch] rounded-md bg-attention-bg p-3 text-sm text-attention-text"
          >
            {readOnly === "archived"
              ? t("products.prices.archivedNote")
              : t("products.suspended")}
          </p>
        ) : null}
        <div className="flex max-w-[70ch] flex-col gap-1">
          <p>
            {t("products.prices.base", {
              price: formatMoney(BigInt(pricing.basePriceCents)),
              unit,
            })}
          </p>
          <p className="text-sm text-muted-foreground">
            {t("products.prices.precedence")}
          </p>
        </div>
        <TierEditor
          productId={product.id}
          basePriceCents={pricing.basePriceCents}
          tiers={pricing.tiers}
          unit={unit}
          readOnly={readOnly !== null}
        />
        <BuyerPrices
          productId={product.id}
          basePriceCents={pricing.basePriceCents}
          prices={pricing.buyerPrices}
          // Only what the dialog draws: the id it sends and the name it shows.
          buyers={agreements.items.map((a) => ({
            id: a.buyerOrgId,
            name: a.buyerName,
          }))}
          today={today}
          readOnly={readOnly !== null}
        />
      </div>
    </>
  );
}
