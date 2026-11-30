/**
 * The product page's buy block (D7-A2; DESIGN.md → Shopping mode): name (the page's H1), supplier, net price
 * with the VAT rate, stock badge, minimum quantity and step, then the add area.
 *
 * - The price is the product's NET base price, in proportional figures (not a column of amounts). The VAT
 *   line shows the product's own rate (`vatRateBps`); no gross amount is shown, because that is arithmetic
 *   and money arithmetic lives only in src/server/domain/money.ts (rule 7).
 * - `BigInt(basePriceCents)` is a type conversion for MoneyText, not a calculation.
 * - Stock is a StatusBadge like every other status (no quantity: buyers never see one), with a
 *   "Provjereno u 14:32" caption when the supplier's stock service has been asked. The time is formatted in
 *   the app's time zone (`formatTime`), never the server's.
 */
import { useTranslations } from "next-intl";
import { MoneyText } from "@/components/domain/money-text";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { formatNumber, formatTime } from "@/lib/format";
import type { ProductDetail } from "@/lib/schemas/search";
import { AddToCart } from "./add-to-cart";

export function BuyBlock({ product }: { product: ProductDetail }) {
  const t = useTranslations("catalogue");
  const unit = t(`units.${product.unit}`);
  const quantity = (qty: number) =>
    t("product.quantityValue", { qty: formatNumber(qty), unit });
  // null = the stock service was never asked (or the value is not a date): no caption.
  const checkedAt =
    product.stockFetchedAt === null ? null : new Date(product.stockFetchedAt);
  const showCheckedAt =
    checkedAt !== null && !Number.isNaN(checkedAt.getTime());

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl">{product.name}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("product.supplier", { name: product.supplierName })}
        </p>
      </div>

      <div>
        <p>
          <MoneyText
            cents={BigInt(product.basePriceCents)}
            className="text-2xl font-semibold"
          />{" "}
          <span className="text-sm text-muted-foreground">
            {t("product.perUnit", { unit })}
          </span>
        </p>
        <p className="text-sm text-muted-foreground">
          {t("product.vat", { rate: formatNumber(product.vatRateBps / 100) })}
        </p>
      </div>

      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <StatusBadge entity="stock" status={product.stock} />
        {showCheckedAt ? (
          <span className="text-xs text-muted-foreground">
            {t("stock.checkedAt", { time: formatTime(checkedAt) })}
          </span>
        ) : null}
      </p>

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">{t("product.minOrder")}</dt>
        <dd>{quantity(product.minOrderQty)}</dd>
        <dt className="text-muted-foreground">{t("product.orderStep")}</dt>
        <dd>{quantity(product.orderStep)}</dd>
      </dl>

      <AddToCart
        productId={product.id}
        outOfStock={product.stock === "out_of_stock"}
        minOrderQty={product.minOrderQty}
        orderStep={product.orderStep}
        unitLabel={unit}
      />
    </div>
  );
}
