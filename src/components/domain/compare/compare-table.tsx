/**
 * CompareTable (stretch S2, S2-A1; DESIGN.md → Components) — up to four products side by side: a column per
 * product, a row per fact. Drawn from the products' `ProductDetail` and nothing else.
 *
 *   header   photo, the name (a link to the product page), „Uklonite iz poređenja“
 *   rows     supplier · price · VAT · availability · minimum quantity · brand · then the products' attributes
 *            — the union over their categories, „—“ where a product has no value (`buildAttributeRows`)
 *
 * - A row whose cells are not all the same says „Razlikuje se“ under its label — in words, not by colour.
 * - The price is the one this buyer pays for one unit (`productPriceDisplay`, ADR 017): an own price is
 *   labelled „Vaša cijena“ with the base price under it. Volume tiers are on the product page. No arithmetic.
 * - A real <table> (`scope` on both kinds of header), so a screen reader says the product and the row with
 *   every cell. One frame; when the columns do not fit (a phone) the table scrolls sideways INSIDE the frame
 *   and the first column stays in view. The scrolling area is focusable, so the arrow keys scroll it.
 *
 * No "use client": a Server Component; only the photo and the remove button are client code.
 */
import type { ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { MoneyText } from "@/components/domain/money-text";
import { TABLE_FRAME } from "@/components/domain/page-skeleton";
import { ProductImage } from "@/components/domain/product-image";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { TEXT_LINK_QUIET } from "@/components/domain/text-link";
import { formatMoney, formatNumber } from "@/lib/format";
import { productPriceDisplay } from "@/lib/pricing/display";
import { productHref } from "@/lib/products/catalogue-href";
import { buildAttributeRows, valuesDiffer } from "@/lib/products/compare";
import type { ProductDetail } from "@/lib/schemas/search";
import { cn } from "@/lib/utils";
import { CompareRemove } from "./compare-remove";

/** The first column (the row's name): 112 px, pinned while the products scroll under it. */
export const COMPARE_LABEL_COLUMN =
  "sticky left-0 z-10 w-28 min-w-28 max-w-28 border-r border-border";
/** A product's column: never narrower than 148 px. */
export const COMPARE_PRODUCT_COLUMN = "min-w-37";
const CELL = "border-t border-border px-3 py-3 text-left align-top";

type Attribute = ProductDetail["attributes"][number];

type Row = {
  id: string;
  label: string;
  differs: boolean;
  cells: ReactNode[];
};

export function CompareTable({ products }: { products: ProductDetail[] }) {
  const t = useTranslations();
  const shown = products.map((product) => product.id);
  const prices = products.map((product) => productPriceDisplay(product));
  const unitOf = (product: ProductDetail) =>
    t(`catalogue.units.${product.unit}`);

  const missing = (
    <>
      <span aria-hidden="true">—</span>
      <span className="sr-only">{t("catalogue.compare.missing")}</span>
    </>
  );

  // The same wording as the product page's specification (SpecificationList).
  const attributeText = ({ value, valueLabel, unit }: Attribute): string => {
    if (typeof value === "boolean") {
      return t(value ? "catalogue.product.yes" : "catalogue.product.no");
    }
    const text =
      typeof value === "number" ? formatNumber(value) : (valueLabel ?? value);
    return unit ? `${text} ${unit}` : text;
  };

  const rows: Row[] = [
    {
      id: "supplier",
      label: t("catalogue.compare.rows.supplier"),
      differs: valuesDiffer(products.map((product) => product.supplierName)),
      cells: products.map((product) => product.supplierName),
    },
    {
      id: "price",
      label: t("catalogue.compare.rows.price"),
      differs: valuesDiffer(prices.map((price) => price.unitPriceCents)),
      cells: products.map((product, i) => {
        const price = prices[i]!;
        return (
          <>
            {price.isYourPrice ? (
              <span className="block text-xs font-medium">
                {t("catalogue.product.prices.yourPrice")}
              </span>
            ) : null}
            <MoneyText
              cents={BigInt(price.unitPriceCents)}
              className="font-semibold"
            />{" "}
            <span className="text-muted-foreground">
              {t("catalogue.product.perUnit", { unit: unitOf(product) })}
            </span>
            {price.basePriceCents !== null ? (
              <span className="block text-xs text-muted-foreground">
                {t("catalogue.product.prices.basePrice", {
                  price: formatMoney(BigInt(price.basePriceCents)),
                })}
              </span>
            ) : null}
          </>
        );
      }),
    },
    {
      id: "vat",
      label: t("catalogue.compare.rows.vat"),
      differs: valuesDiffer(products.map((product) => product.vatRateBps)),
      cells: products.map((product) =>
        t("catalogue.compare.vatValue", {
          rate: formatNumber(product.vatRateBps / 100),
        }),
      ),
    },
    {
      id: "stock",
      label: t("catalogue.compare.rows.stock"),
      differs: valuesDiffer(products.map((product) => product.stock)),
      cells: products.map((product) => (
        <StatusBadge key={product.id} entity="stock" status={product.stock} />
      )),
    },
    {
      id: "minOrder",
      label: t("catalogue.product.minOrder"),
      differs: valuesDiffer(
        products.map((product) => `${product.minOrderQty} ${product.unit}`),
      ),
      cells: products.map((product) =>
        t("catalogue.product.quantityValue", {
          qty: formatNumber(product.minOrderQty),
          unit: unitOf(product),
        }),
      ),
    },
    {
      id: "brand",
      label: t("products.form.fields.brand.label"),
      differs: valuesDiffer(products.map((product) => product.brand || null)),
      cells: products.map((product) => product.brand || missing),
    },
    ...buildAttributeRows(products).map((row) => ({
      id: `attribute:${row.id}`,
      label: row.label,
      differs: row.differs,
      cells: row.cells.map((cell) => (cell ? attributeText(cell) : missing)),
    })),
  ];

  const tableLabel = t("catalogue.compare.tableLabel", {
    count: products.length,
  });

  return (
    <div data-slot="compare-table" className={TABLE_FRAME}>
      <div
        role="region"
        aria-label={tableLabel}
        tabIndex={0}
        // The frame clips: the focus ring is drawn inside the area.
        className="overflow-x-auto focus-visible:-outline-offset-2"
      >
        <table className="w-full border-separate border-spacing-0 text-sm">
          <caption className="sr-only">{tableLabel}</caption>
          <thead>
            <tr>
              <th
                scope="col"
                className={cn(COMPARE_LABEL_COLUMN, "bg-surface px-3 py-3")}
              >
                <span className="sr-only">
                  {t("catalogue.compare.rowHeader")}
                </span>
              </th>
              {products.map((product) => (
                <th
                  key={product.id}
                  scope="col"
                  className={cn(
                    COMPARE_PRODUCT_COLUMN,
                    "bg-surface px-3 py-3 text-left align-top font-medium",
                  )}
                >
                  <ProductImage
                    imageId={product.images[0]?.imageId ?? null}
                    // The name is right below.
                    alt=""
                    sizes="96px"
                    className="mb-2 w-24"
                  />
                  <Link
                    href={productHref(product.id)}
                    className={cn(TEXT_LINK_QUIET, "[overflow-wrap:anywhere]")}
                  >
                    {product.name}
                  </Link>
                  <div>
                    <CompareRemove
                      productId={product.id}
                      name={product.name}
                      shown={shown}
                    />
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <th
                  scope="row"
                  className={cn(
                    COMPARE_LABEL_COLUMN,
                    CELL,
                    "bg-background font-medium [overflow-wrap:anywhere]",
                  )}
                >
                  {row.label}
                  {row.differs ? (
                    <span className="block text-xs font-normal text-muted-foreground">
                      {t("catalogue.compare.differs")}
                    </span>
                  ) : null}
                </th>
                {row.cells.map((cell, i) => (
                  <td
                    key={products[i]!.id}
                    className={cn(CELL, "[overflow-wrap:anywhere]")}
                  >
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
