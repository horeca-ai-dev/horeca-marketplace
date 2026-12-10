/**
 * /kupac/korpa (D8-A1; matrix: cart.view) — the buyer organization's cart.
 *
 * One read, through the domain, in one transaction (rule 4): `getCart`. The amounts with VAT are then
 * computed from that view by the checkout's pure code (`cartAmounts` — no query, no stock API). `loadPage`
 * turns a domain error into the buyer area's status page.
 *
 * The purchase mode per supplier group lives in `?direct=` and is read in the browser (ModeOptions), so this
 * page does not read its search parameters. CartPageSync hands the fresh cart to the header count and the
 * steppers, and renders this page again after every cart change.
 */
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";
import { CartPageSync } from "@/components/domain/cart/cart-page-sync";
import { CartPageView } from "@/components/domain/cart/cart-page-view";
import { EmptyCartAction } from "@/components/domain/cart/empty-cart-action";
import { EmptyState } from "@/components/domain/empty-state";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { PageHeader } from "@/components/domain/shell/page-header";
import { CATALOGUE_HREF } from "@/lib/products/catalogue-href";
import { requireArea } from "@/server/auth/guard";
import { cartAmounts } from "@/server/checkout/cart-amounts";
import { withTx } from "@/server/db/tx";
import { getCart } from "@/server/domain/cart";
import { loadPage } from "@/server/http/load-page";

export default async function CartPage() {
  const { actor } = await requireArea("/kupac");
  const result = await loadPage(() =>
    withTx(actor, (tx) => getCart(tx, actor)),
  );
  if (!result.ok) return <ForbiddenPage area="buyer" />;
  const view = result.data;
  const t = await getTranslations("cart");

  return (
    <>
      <PageHeader title={t("title")} />
      <CartPageSync view={view} />
      {view.lineCount === 0 ? (
        <EmptyState
          message={t("empty")}
          // Takes the focus when the buyer has just removed the last line.
          action={
            <EmptyCartAction href={CATALOGUE_HREF}>
              {t("emptyAction")}
            </EmptyCartAction>
          }
        />
      ) : (
        // ModeOptions reads the URL's search parameters in the browser.
        <Suspense>
          <CartPageView view={view} amounts={cartAmounts(view)} />
        </Suspense>
      )}
    </>
  );
}
