/**
 * StockBadge (DESIGN.md → Components): what the catalogue knows about a product's availability, as a badge
 * with an optional "Provjereno u 14:32" caption.
 *
 * The catalogue contract (`StockBadge` in src/lib/schemas/search.ts) carries the state only, no quantity, so
 * "in stock" has its own label here ("Na stanju"). `status.stock.in_stock` ("Na stanju · {qty} {unit}") stays
 * for the places that do know the quantity. The tone comes from the same STATUS_MAP either way.
 *
 * No "use client": works in Server and Client Components. The time is formatted in the app's time zone
 * (`formatTime`), never the server's.
 */
import { useTranslations } from "next-intl";
import { StatusBadge } from "@/components/domain/status-badge/status-badge";
import { STATUS_MAP } from "@/components/domain/status-badge/status-map";
import { ToneBadge } from "@/components/domain/status-badge/tone-badge";
import { formatTime } from "@/lib/format";
import type { StockBadge as StockState } from "@/lib/schemas/search";

export function StockBadge({
  stock,
  fetchedAt = null,
}: {
  stock: StockState;
  /** When the supplier's stock service was last asked (ISO 8601); null = never, no caption. */
  fetchedAt?: string | null;
}) {
  const t = useTranslations("catalogue.stock");
  const checked = fetchedAt === null ? null : new Date(fetchedAt);
  const showChecked = checked !== null && !Number.isNaN(checked.getTime());

  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {stock === "in_stock" ? (
        <ToneBadge tone={STATUS_MAP.stock.in_stock.tone}>
          {t("inStock")}
        </ToneBadge>
      ) : (
        <StatusBadge entity="stock" status={stock} />
      )}
      {showChecked ? (
        <span className="text-xs text-muted-foreground">
          {t("checkedAt", { time: formatTime(checked) })}
        </span>
      ) : null}
    </span>
  );
}
