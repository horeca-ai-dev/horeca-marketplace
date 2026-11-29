"use client";

/**
 * The active filters as removable chips above the grid, with "Poništite sve" (D7-A1; DESIGN.md →
 * Shopping mode → Filters). Which chips there are, and what remains when one is removed, is decided by
 * `activeFilterChips` (pure, tested); this component only words and draws them.
 *
 * A chip is a link that removes its filter: white with the control border and an ✕ — not a badge (a
 * badge is a tint with a dot and is never clickable) and not a button's solid fill. Its accessible name
 * says what it does: "Uklonite filter: Dobavljač: Vetro Pro d.o.o.".
 *
 * Names come from the facets. `filters.unknown` is the ONE fallback, for a name the facets do not have
 * (the stub search returns none): the chip is still there and still removable.
 */
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { Icon } from "@/components/ui/icon";
import { formatMoney, formatNumber } from "@/lib/format";
import {
  activeFilterChips,
  type FilterChip,
} from "@/lib/products/catalogue-chips";
import { clearFilters } from "@/lib/products/catalogue-url";
import type { SearchFacets } from "@/lib/schemas/search";
import { FilterLink, useCatalogueUrl } from "./catalogue-navigation";

const CHIP =
  "inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-md border border-input bg-background px-2 text-sm text-foreground transition-colors hover:bg-surface pointer-coarse:min-h-11";

export function ActiveFilterChips({
  facets,
  categoryName,
}: {
  facets: SearchFacets;
  /** The chosen category's name; null when none is chosen or it is not known. */
  categoryName: string | null;
}) {
  const t = useTranslations("catalogue.filters");
  const { filters } = useCatalogueUrl();
  const chips = activeFilterChips(filters, facets, categoryName);
  if (chips.length === 0) return null;

  const unknown = t("unknown");
  const money = (cents: number) => formatMoney(BigInt(cents));
  const amount = (value: number, unit: string | null) =>
    unit ? `${formatNumber(value, 6)} ${unit}` : formatNumber(value, 6);
  /** "from – to", "from" or "to", whichever ends the range has. */
  const span = <V,>(
    keys: { both: V; min: V; max: V },
    min: string | undefined,
    max: string | undefined,
  ): [V, { min: string; max: string }] => [
    min !== undefined && max !== undefined
      ? keys.both
      : min !== undefined
        ? keys.min
        : keys.max,
    { min: min ?? "", max: max ?? "" },
  ];

  function text(chip: FilterChip): string {
    switch (chip.kind) {
      case "category":
        return t("chips.category", { name: chip.name ?? unknown });
      case "supplier":
        return t("chips.supplier", { name: chip.name ?? unknown });
      case "price": {
        const [key, values] = span(
          {
            both: "chips.priceBoth",
            min: "chips.priceMin",
            max: "chips.priceMax",
          } as const,
          chip.minCents === undefined ? undefined : money(chip.minCents),
          chip.maxCents === undefined ? undefined : money(chip.maxCents),
        );
        return t(key, values);
      }
      case "enum":
        return t("chips.value", {
          label: chip.label ?? unknown,
          value: chip.value ?? unknown,
        });
      case "boolean":
        return t("chips.value", {
          label: chip.label ?? unknown,
          value: chip.value ? t("boolean.yes") : t("boolean.no"),
        });
      case "range": {
        const [key, values] = span(
          {
            both: "chips.rangeBoth",
            min: "chips.rangeMin",
            max: "chips.rangeMax",
          } as const,
          chip.min === undefined ? undefined : amount(chip.min, chip.unit),
          chip.max === undefined ? undefined : amount(chip.max, chip.unit),
        );
        return t(key, { label: chip.label ?? unknown, ...values });
      }
    }
  }

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <ul aria-label={t("chips.label")} className="contents">
        {chips.map((chip) => {
          const label = text(chip);
          return (
            <li key={chip.id} className="max-w-full">
              <FilterLink
                to={chip.without}
                aria-label={t("chips.remove", { filter: label })}
                className={CHIP}
              >
                <span className="truncate">{label}</span>
                <Icon icon={X} size={16} />
              </FilterLink>
            </li>
          );
        })}
      </ul>
      <FilterLink
        to={clearFilters(filters)}
        className="inline-flex min-h-8 items-center rounded-md px-2 text-sm font-semibold text-primary hover:bg-surface pointer-coarse:min-h-11"
      >
        {t("chips.clear")}
      </FilterLink>
    </div>
  );
}
