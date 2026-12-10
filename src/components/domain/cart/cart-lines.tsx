/**
 * The cart as a read-only list (D8-A1; DESIGN.md → Cart drawer): the lines grouped by supplier — each group
 * is one future sub-order — with the group's sub-total, then the total. Used by the cart drawer and, until
 * the full cart page lands (D8-A1, second part), by /kupac/korpa.
 *
 * - All amounts are NET and come from the `CartView` as the server computed them; `BigInt()` is a type
 *   conversion for MoneyText, not arithmetic (rule 7). VAT is added at checkout, and the note says so.
 * - Line amounts and totals stack in a column: tabular figures, right-aligned (DESIGN.md → Figures).
 * - A line whose product the buyer can no longer see has no name to show (RLS hides the product), so those
 *   lines are only counted.
 *
 * No "use client": works in the Server Component page and inside the client drawer.
 */
import { useTranslations } from "next-intl";
import { MoneyText } from "@/components/domain/money-text";
import { ProductImage } from "@/components/domain/product-image";
import { formatNumber } from "@/lib/format";
import type { CartView } from "@/lib/schemas/cart";

export function CartLines({
  view,
  heading: Heading = "h3",
}: {
  view: CartView;
  /** The level of the supplier headings: under the drawer's title (h2) or the page's H1. */
  heading?: "h2" | "h3";
}) {
  const t = useTranslations();
  return (
    <div data-slot="cart-lines" className="flex flex-col gap-6">
      {view.groups.map((group) => (
        <section key={group.supplierOrgId}>
          <Heading className="text-base font-semibold">
            {group.supplierName}
          </Heading>
          <ul
            aria-label={t("cart.lines", { name: group.supplierName })}
            className="mt-2 divide-y divide-border border-y border-border"
          >
            {group.lines.map((line) => (
              <li key={line.productId} className="flex items-center gap-3 py-3">
                <ProductImage
                  imageId={line.mainImage?.imageId ?? null}
                  // The name is right next to it.
                  alt=""
                  sizes="48px"
                  iconSize={20}
                  className="size-12"
                />
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-sm">{line.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {t("cart.lineQuantity", {
                      qty: formatNumber(line.quantity),
                      unit: t(`catalogue.units.${line.unit}`),
                    })}
                  </p>
                </div>
                <MoneyText
                  cents={BigInt(line.lineTotalCents)}
                  tabular
                  className="text-sm"
                />
              </li>
            ))}
          </ul>
          <p className="mt-2 flex items-baseline justify-between gap-4 text-sm">
            <span className="text-muted-foreground">{t("cart.subtotal")}</span>
            <MoneyText cents={BigInt(group.subtotalCents)} tabular />
          </p>
        </section>
      ))}
      {view.unavailableLines.length > 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("cart.unavailable", { count: view.unavailableLines.length })}
        </p>
      ) : null}
    </div>
  );
}

/** The cart's net total with the note that VAT comes at checkout. */
export function CartTotal({ view }: { view: CartView }) {
  const t = useTranslations("cart");
  return (
    <div data-slot="cart-total">
      <p className="flex items-baseline justify-between gap-4">
        <span className="font-semibold">
          {t("total")}{" "}
          <span className="text-sm font-normal text-muted-foreground">
            {t("netNote")}
          </span>
        </span>
        <MoneyText
          cents={BigInt(view.totalCents)}
          tabular
          className="font-semibold"
        />
      </p>
      <p className="mt-1 text-xs text-muted-foreground">{t("vatNote")}</p>
    </div>
  );
}
