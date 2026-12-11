/**
 * The product page's buy block (D7-A2; DESIGN.md → Shopping mode): name (the page's H1), supplier, net price
 * with the VAT rate, stock badge, minimum quantity and step, then the add area.
 *
 * - The price is NET, in proportional figures (not a column of amounts). The VAT line shows the product's own
 *   rate (`vatRateBps`); no gross amount is shown, because that is arithmetic and money arithmetic lives only
 *   in src/server/domain/money.ts (rule 7). `BigInt(…)` is a type conversion for MoneyText, not a calculation.
 * - Stretch S1 (S1-A1, ADR 017): a buyer with an own price valid today sees it as the price, labelled „Vaša
 *   cijena“ in words, with the base price and the last day next to it. Otherwise the product's volume tiers are
 *   listed (amounts stack: tabular, right-aligned). `productPriceDisplay` decides — an own price hides the
 *   tiers, because it wins over them. The values are the actor's own (`getProductDetail`).
 * - Stock is a StatusBadge like every other status (no quantity: buyers never see one), with a
 *   "Provjereno u 14:32" caption when the supplier's stock service has been asked. The time is formatted in
 *   the app's time zone (`formatTime`), never the server's.
 * - Stretch S2 (S2-A1): the „Uporedite“ checkbox and the compare selection's line, under the add area.
 * - `agreement` (D9-A3) is given only when a BUYER looks at the page: the contract with this supplier — the
 *   request action, "Zahtjev poslat" or the active contract. Without it (a supplier or the platform admin
 *   looking at the product) nothing about contracts is drawn.
 */
import { useTranslations } from "next-intl";
import { RequestAgreement } from "@/components/domain/agreements/request-agreement";
import { CompareStatus } from "@/components/domain/compare/compare-status";
import { CompareToggle } from "@/components/domain/compare/compare-toggle";
import { MoneyText } from "@/components/domain/money-text";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { formatMoney, formatNumber, formatTime } from "@/lib/format";
import {
  formatIsoDate,
  productPriceDisplay,
  type ProductPriceDisplay,
} from "@/lib/pricing/display";
import type { AgreementState } from "@/lib/schemas/agreement";
import type { ProductDetail } from "@/lib/schemas/search";
import { AddToCart } from "./add-to-cart";

/** Where the buyer stands with the product's supplier, and the one next step (DESIGN.md → ContractStatus). */
function ContractBlock({
  product,
  agreement,
}: {
  product: ProductDetail;
  agreement: AgreementState;
}) {
  const t = useTranslations("catalogue.product.contract");
  return (
    <section
      aria-label={t("title")}
      data-slot="product-contract"
      // Takes the focus when „Zatražite ugovor" is replaced by „Zahtjev poslat." (RequestAgreement).
      data-focus-after=""
      tabIndex={-1}
      className="flex flex-col items-start gap-2 border-t border-border pt-4"
    >
      {agreement.status === "none" ? null : (
        <StatusBadge entity="contract" status={agreement.status} />
      )}
      <p className="text-sm text-muted-foreground">{t(agreement.status)}</p>
      {agreement.status === "none" ? (
        <RequestAgreement
          supplierOrgId={product.supplierOrgId}
          supplierName={product.supplierName}
        />
      ) : null}
    </section>
  );
}

/** The product's volume tiers: „od 3 kom“ → the net unit price from that quantity of one line. */
function PriceTiers({
  tiers,
  unit,
}: {
  tiers: ProductPriceDisplay["tiers"];
  unit: string;
}) {
  const t = useTranslations("catalogue.product");
  return (
    <section aria-labelledby="product-price-tiers" data-slot="price-tiers">
      <h2 id="product-price-tiers" className="text-base font-medium">
        {t("prices.tiersTitle")}
      </h2>
      <ul className="mt-2 divide-y divide-border rounded-md border border-border text-sm">
        {tiers.map((tier) => (
          <li
            key={tier.minQuantity}
            className="flex items-baseline justify-between gap-4 px-3 py-2"
          >
            <span>
              {t("prices.tierFrom", {
                qty: formatNumber(tier.minQuantity),
                unit,
              })}
            </span>
            <span className="flex items-baseline gap-1">
              <MoneyText cents={BigInt(tier.unitPriceCents)} tabular />
              <span className="text-muted-foreground">
                {t("perUnit", { unit })}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-muted-foreground">
        {t("prices.tiersNote")}
      </p>
    </section>
  );
}

export function BuyBlock({
  product,
  agreement,
}: {
  product: ProductDetail;
  /** The buyer's contract state with the supplier; `undefined` = the viewer is not a buyer. */
  agreement?: AgreementState;
}) {
  const t = useTranslations("catalogue");
  const unit = t(`units.${product.unit}`);
  const quantity = (qty: number) =>
    t("product.quantityValue", { qty: formatNumber(qty), unit });
  // null = the stock service was never asked (or the value is not a date): no caption.
  const checkedAt =
    product.stockFetchedAt === null ? null : new Date(product.stockFetchedAt);
  const showCheckedAt =
    checkedAt !== null && !Number.isNaN(checkedAt.getTime());
  const price = productPriceDisplay(product);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl">{product.name}</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("product.supplier", { name: product.supplierName })}
        </p>
      </div>

      <div data-slot="product-price">
        {price.isYourPrice ? (
          <p className="text-sm font-medium">{t("product.prices.yourPrice")}</p>
        ) : null}
        <p>
          <MoneyText
            cents={BigInt(price.unitPriceCents)}
            className="text-2xl font-semibold"
          />{" "}
          <span className="text-sm text-muted-foreground">
            {t("product.perUnit", { unit })}
          </span>
        </p>
        <p className="text-sm text-muted-foreground">
          {t("product.vat", { rate: formatNumber(product.vatRateBps / 100) })}
        </p>
        {price.basePriceCents !== null ? (
          <p className="text-sm text-muted-foreground">
            {t("product.prices.basePrice", {
              price: formatMoney(BigInt(price.basePriceCents)),
            })}
            {price.validTo !== null
              ? ` · ${t("product.prices.validTo", { date: formatIsoDate(price.validTo) })}`
              : null}
          </p>
        ) : null}
      </div>

      {price.tiers.length > 0 ? (
        <PriceTiers tiers={price.tiers} unit={unit} />
      ) : null}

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

      <div>
        <CompareToggle productId={product.id} name={product.name} />
        <CompareStatus />
      </div>

      {agreement ? (
        <ContractBlock product={product} agreement={agreement} />
      ) : null}
    </div>
  );
}
