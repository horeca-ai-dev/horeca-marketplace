/**
 * /buyer/cart (D8-A1; matrix: cart.view) — the buyer organization's cart.
 *
 * FIRST PART of D8-A1: a read-only view (the lines by supplier, sub-totals, the net total), so the header's
 * cart link and the drawer's "Pregledajte korpu" have a real page to open. The second part turns it into the
 * full cart: quantity stepper and remove per line, stock badges, the purchase mode per supplier group, VAT
 * and gross totals. Until then a quantity is changed where the product is (catalogue tile, product page).
 *
 * One read, through the domain, in one transaction (rule 4); `loadPage` turns a domain error into the
 * buyer area's status page.
 */
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { CartLines, CartTotal } from "@/components/domain/cart/cart-lines";
import { EmptyState } from "@/components/domain/empty-state";
import { ForbiddenPage } from "@/components/domain/errors/status-pages";
import { PageHeader } from "@/components/domain/shell/page-header";
import { Button } from "@/components/ui/button";
import { CATALOGUE_HREF } from "@/lib/products/catalogue-href";
import { requireArea } from "@/server/auth/guard";
import { withTx } from "@/server/db/tx";
import { getCart } from "@/server/domain/cart";
import { loadPage } from "@/server/http/load-page";

export default async function CartPage() {
  const { actor } = await requireArea("/buyer");
  const result = await loadPage(() =>
    withTx(actor, (tx) => getCart(tx, actor)),
  );
  if (!result.ok) return <ForbiddenPage area="buyer" />;
  const view = result.data;
  const t = await getTranslations("cart");

  return (
    <>
      <PageHeader title={t("title")} />
      {view.lineCount === 0 ? (
        <EmptyState
          message={t("empty")}
          action={
            <Button asChild>
              <Link href={CATALOGUE_HREF}>{t("emptyAction")}</Link>
            </Button>
          }
        />
      ) : (
        <div className="flex max-w-2xl flex-col gap-6">
          <CartLines view={view} heading="h2" />
          <CartTotal view={view} />
        </div>
      )}
    </>
  );
}
