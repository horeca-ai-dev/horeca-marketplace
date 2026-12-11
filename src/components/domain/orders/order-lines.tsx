/**
 * The lines of one sub-order as checkout stored them (`OrderLine`, rule 8): name, SKU, quantity × net unit price and
 * the line's net amount. Shared by the buyer's order confirmation (D9-A2) and the supplier's sub-order panel (D10-A1).
 * Presentational, no arithmetic: every amount is the contract's own; `BigInt()` is a type conversion for MoneyText.
 */
import { useTranslations } from "next-intl";
import { MoneyText } from "@/components/domain/money-text";
import { formatMoney, formatNumber } from "@/lib/format";
import type { OrderLine } from "@/lib/schemas/order";
import { cn } from "@/lib/utils";

function Line({ line }: { line: OrderLine }) {
  const t = useTranslations();
  // `unit` is a plain string in the contract: a known unit has a short label, anything else is shown as stored.
  const unitKey = `catalogue.units.${line.unit}` as Parameters<typeof t>[0];
  return (
    <li className="flex items-start justify-between gap-4 py-3">
      <div className="flex min-w-0 flex-col gap-1 wrap-anywhere">
        <p>{line.name}</p>
        <p className="text-sm text-muted-foreground">
          {line.sku} ·{" "}
          {t("checkout.line.quantityPrice", {
            qty: formatNumber(line.quantity),
            unit: t.has(unitKey) ? t(unitKey) : line.unit,
            price: formatMoney(BigInt(line.unitPriceCents)),
          })}{" "}
          · {t("catalogue.list.priceNote")}
        </p>
      </div>
      <MoneyText
        cents={BigInt(line.netCents)}
        tabular
        className="shrink-0 font-medium"
      />
    </li>
  );
}

/** A 1 px ruled list of lines; `label` names it for screen readers ("Stavke: Mlin d.o.o."). */
export function OrderLines({
  lines,
  label,
  className,
}: {
  lines: OrderLine[];
  label: string;
  className?: string;
}) {
  return (
    <ul
      aria-label={label}
      className={cn("divide-y divide-border border-y border-border", className)}
    >
      {lines.map((line, index) => (
        // Lines have no id in the contract; their position in the sub-order is stable.
        <Line key={index} line={line} />
      ))}
    </ul>
  );
}
