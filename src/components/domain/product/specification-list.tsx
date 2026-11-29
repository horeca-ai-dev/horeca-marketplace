/**
 * The product page's specification (D7-A2; DESIGN.md → Shopping mode): a two-column list — label left, value
 * right, rows separated by 1 px. First the product's own identifiers (brand, SKU, GTIN, MPN — only the ones it
 * has), then its category attributes in the order of their definitions, each value with its unit.
 *
 * A <dl>, so a screen reader reads "label, value" pairs. Values: an enum shows the option's Montenegrin name,
 * a boolean "Da" / "Ne", a number the decimal comma.
 */
import { useTranslations } from "next-intl";
import { formatNumber } from "@/lib/format";
import type { ProductDetail } from "@/lib/schemas/search";

type Attribute = ProductDetail["attributes"][number];

export function SpecificationList({ product }: { product: ProductDetail }) {
  const t = useTranslations();

  const valueOf = ({ value, valueLabel, unit }: Attribute): string => {
    if (typeof value === "boolean") {
      return t(value ? "catalogue.product.yes" : "catalogue.product.no");
    }
    const text =
      typeof value === "number" ? formatNumber(value) : (valueLabel ?? value);
    return unit ? `${text} ${unit}` : text;
  };

  const rows: { key: string; label: string; value: string }[] = [
    {
      key: "brand",
      label: t("products.form.fields.brand.label"),
      value: product.brand,
    },
    { key: "sku", label: t("catalogue.product.sku"), value: product.sku },
    {
      key: "gtin",
      label: t("products.form.fields.gtin.label"),
      value: product.gtin,
    },
    {
      key: "mpn",
      label: t("products.form.fields.mpn.label"),
      value: product.mpn,
    },
  ].flatMap((row) =>
    row.value ? [{ ...row, key: `id:${row.key}`, value: row.value }] : [],
  );
  for (const attribute of product.attributes) {
    rows.push({
      key: `attribute:${attribute.key}`,
      label: attribute.label,
      value: valueOf(attribute),
    });
  }

  return (
    <dl className="max-w-3xl border-t border-border text-sm">
      {rows.map((row) => (
        <div
          key={row.key}
          className="grid grid-cols-2 gap-x-4 border-b border-border py-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]"
        >
          <dt className="text-muted-foreground">{row.label}</dt>
          <dd className="min-w-0 break-words">{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}
