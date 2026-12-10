/**
 * The cart page, drawn from a `CartView` and its amounts (D8-A1; DESIGN.md → Key layouts → Cart). Used by the
 * route (`/kupac/korpa`) and by the sample on /dev/style.
 *
 *   left    one card per supplier — a future sub-order: its lines (photo, name, unit price and — stretch S1 —
 *           where it comes from when it is not the base price: „Vaša cijena“ / „Količinska cijena“, stock badge,
 *           "price changed", quantity stepper, remove, line amount), the group's net / VAT / gross, and the
 *           purchase mode as radio options. Then the lines that are no longer on offer (remove only).
 *   right   the summary, pinned from `lg` (below the groups on smaller screens): net, VAT, gross, and the
 *           page's ONE solid green button.
 *
 * - Every amount comes from the server (`CartAmounts`); `BigInt()` is a type conversion for MoneyText, never
 *   arithmetic (rule 7). Amounts stack in columns: tabular figures, right-aligned.
 * - The stock badge is the cart's own (`CartView`, the 5-minute cache). It blocks nothing here: the checkout
 *   asks every supplier again. A group with a line that is out of stock or unknown says so in one sentence.
 * - The `data-cart-*` attributes (group, heading, line) are what cart-focus.ts reads to move the keyboard
 *   focus when a line is removed; the headings take the focus by script only (`tabIndex={-1}`).
 * - "Nastavite na porudžbinu" leads to the checkout with the chosen modes (CheckoutLink, D9-A1); it is switched
 *   off with a visible reason only when the cart holds nothing that can be ordered.
 *
 * No "use client": a Server Component; the steppers, the remove buttons and the mode radios are client code.
 */
import { useId } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { MoneyText } from "@/components/domain/money-text";
import { ProductImage } from "@/components/domain/product-image";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { Button } from "@/components/ui/button";
import type { Amounts, CartAmounts } from "@/lib/cart/amounts";
import { formatMoney, formatNumber } from "@/lib/format";
import { cartPriceNote } from "@/lib/pricing/display";
import { productHref } from "@/lib/products/catalogue-href";
import type {
  AvailableCartLine,
  CartSupplierGroup,
  CartView,
} from "@/lib/schemas/cart";
import { cn } from "@/lib/utils";
import { CartLineControls, RemoveGoneLine } from "./cart-line-controls";
import { CheckoutLink } from "./checkout-link";
import { ModeOptions } from "./mode-options";
import { TEXT_LINK_QUIET } from "@/components/domain/text-link";

/** The page's two columns; the skeleton (loading.tsx) uses the same classes. */
export const CART_LAYOUT =
  "grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start";
export const CART_CARD = "rounded-md border border-border p-4";
/** A panel on `--surface`, not a card: only repeated items (the supplier groups) are framed (DESIGN.md). */
export const CART_SUMMARY = "rounded-md bg-surface p-4 lg:sticky lg:top-4";

const ZERO: Amounts = { netCents: 0, vatCents: 0, grossCents: 0 };

/** Net / VAT / gross as one right-aligned column; the gross row is the one that counts. Also on the checkout. */
export function AmountRows({
  amounts,
  labels,
  className,
}: {
  amounts: Amounts;
  labels: { net: string; vat: string; gross: string };
  className?: string;
}) {
  const row = "flex items-baseline justify-between gap-4";
  return (
    <dl className={cn("flex flex-col gap-1 text-sm", className)}>
      <div className={row}>
        <dt className="text-muted-foreground">{labels.net}</dt>
        <dd>
          <MoneyText cents={BigInt(amounts.netCents)} tabular />
        </dd>
      </div>
      <div className={row}>
        <dt className="text-muted-foreground">{labels.vat}</dt>
        <dd>
          <MoneyText cents={BigInt(amounts.vatCents)} tabular />
        </dd>
      </div>
      <div className={cn(row, "text-base font-semibold")}>
        <dt>{labels.gross}</dt>
        <dd>
          <MoneyText cents={BigInt(amounts.grossCents)} tabular />
        </dd>
      </div>
    </dl>
  );
}

function Line({
  line,
  netCents,
}: {
  line: AvailableCartLine;
  netCents: number;
}) {
  const t = useTranslations();
  const unit = t(`catalogue.units.${line.unit}`);
  // Stretch S1: where the unit price comes from, in words — „Vaša cijena“ or a volume tier — and the base price.
  const priceNote = cartPriceNote(line);
  return (
    <li data-cart-line="" className="flex gap-3 py-4">
      <ProductImage
        imageId={line.mainImage?.imageId ?? null}
        // The name is right next to it.
        alt=""
        sizes="64px"
        className="size-16"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p>
              <Link
                href={productHref(line.productId)}
                className={TEXT_LINK_QUIET}
              >
                {line.name}
              </Link>
            </p>
            <p className="text-sm text-muted-foreground">
              <MoneyText cents={BigInt(line.unitPriceCents)} />{" "}
              {t("catalogue.product.perUnit", { unit })} ·{" "}
              {t("catalogue.list.priceNote")}
            </p>
            {priceNote ? (
              <p data-slot="cart-price-source" className="text-sm">
                <span className="font-medium">
                  {t(`cart.line.source.${priceNote.source}`)}
                </span>
                {priceNote.basePriceCents !== null ? (
                  <span className="text-muted-foreground">
                    {" · "}
                    {t("cart.line.basePrice", {
                      price: formatMoney(BigInt(priceNote.basePriceCents)),
                    })}
                  </span>
                ) : null}
              </p>
            ) : null}
          </div>
          <MoneyText
            cents={BigInt(netCents)}
            tabular
            className="shrink-0 font-medium"
          />
        </div>
        <p>
          <StatusBadge entity="stock" status={line.stock} />
        </p>
        {line.priceChanged ? (
          <p className="text-sm font-medium">
            {t("cart.line.priceChanged", {
              old: formatMoney(BigInt(line.unitPriceCentsSeen)),
            })}
          </p>
        ) : null}
        <CartLineControls
          productId={line.productId}
          name={line.name}
          rules={{ minOrderQty: line.minOrderQty, orderStep: line.orderStep }}
          unitLabel={unit}
        />
      </div>
    </li>
  );
}

function SupplierGroup({
  group,
  amounts,
  activeSupplierIds,
}: {
  group: CartSupplierGroup;
  amounts: CartAmounts;
  activeSupplierIds: readonly string[];
}) {
  const t = useTranslations("cart");
  const titleId = useId();
  const groupAmounts = amounts.groups[group.supplierOrgId] ?? ZERO;
  const stockUnsure = group.lines.some(
    (line) => line.stock === "out_of_stock" || line.stock === "unknown",
  );
  return (
    <section
      aria-labelledby={titleId}
      data-slot="cart-supplier-group"
      data-cart-group=""
      className={CART_CARD}
    >
      <h2
        id={titleId}
        tabIndex={-1}
        data-cart-heading=""
        className="rounded-md text-lg"
      >
        {group.supplierName}
      </h2>
      <ul
        aria-label={t("lines", { name: group.supplierName })}
        className="mt-2 divide-y divide-border border-y border-border"
      >
        {group.lines.map((line) => (
          <Line
            key={line.productId}
            line={line}
            netCents={
              amounts.lines[line.productId]?.netCents ?? line.lineTotalCents
            }
          />
        ))}
      </ul>
      {stockUnsure ? (
        <p className="mt-3 text-sm text-muted-foreground">
          {t("group.stockNote")}
        </p>
      ) : null}
      <AmountRows
        amounts={groupAmounts}
        labels={{
          net: t("group.net"),
          vat: t("group.vat"),
          gross: t("group.gross"),
        }}
        className="mt-3 ml-auto max-w-xs"
      />
      <div className="mt-4">
        <ModeOptions
          supplierOrgId={group.supplierOrgId}
          supplierName={group.supplierName}
          agreement={group.agreement}
          grossCents={groupAmounts.grossCents}
          activeSupplierIds={activeSupplierIds}
        />
      </div>
    </section>
  );
}

export function CartPageView({
  view,
  amounts,
}: {
  view: CartView;
  amounts: CartAmounts;
}) {
  const t = useTranslations("cart");
  const summaryId = useId();
  const goneId = useId();
  const reasonId = useId();
  const activeSupplierIds = view.groups
    .filter((group) => group.agreement.status === "active")
    .map((group) => group.supplierOrgId);

  return (
    <div className={CART_LAYOUT}>
      <div className="flex min-w-0 flex-col gap-6">
        {view.groups.map((group) => (
          <SupplierGroup
            key={group.supplierOrgId}
            group={group}
            amounts={amounts}
            activeSupplierIds={activeSupplierIds}
          />
        ))}
        {view.unavailableLines.length > 0 ? (
          <section
            aria-labelledby={goneId}
            data-cart-group=""
            className={CART_CARD}
          >
            <h2
              id={goneId}
              tabIndex={-1}
              data-cart-heading=""
              className="rounded-md text-lg"
            >
              {t("gone.title")}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("gone.description")}
            </p>
            <ul className="mt-2 divide-y divide-border border-y border-border">
              {view.unavailableLines.map((line) => (
                <li
                  key={line.productId}
                  data-cart-line=""
                  className="flex items-center justify-between gap-4 py-2"
                >
                  <span className="text-sm">
                    {t("gone.line", { qty: formatNumber(line.quantity) })}
                  </span>
                  <RemoveGoneLine
                    productId={line.productId}
                    quantity={line.quantity}
                  />
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>

      <aside
        aria-labelledby={summaryId}
        data-slot="cart-summary"
        className={CART_SUMMARY}
      >
        <h2 id={summaryId} className="text-lg">
          {t("summary.title")}
        </h2>
        <AmountRows
          amounts={amounts.total}
          labels={{
            net: t("summary.net"),
            vat: t("summary.vat"),
            gross: t("summary.gross"),
          }}
          className="mt-3"
        />
        {view.groups.length > 0 ? (
          <CheckoutLink>{t("summary.checkout")}</CheckoutLink>
        ) : (
          <>
            <Button
              type="button"
              variant="primary"
              aria-disabled="true"
              aria-describedby={reasonId}
              className="mt-4 w-full cursor-not-allowed opacity-50 hover:bg-primary"
            >
              {t("summary.checkout")}
            </Button>
            <p id={reasonId} className="mt-2 text-xs text-muted-foreground">
              {t("summary.checkoutNothing")}
            </p>
          </>
        )}
      </aside>
    </div>
  );
}
